import * as React from "react";
import { cn } from "@/lib/utils";

export interface ScrollBarProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: "vertical" | "horizontal";
}

export const ScrollBar = React.forwardRef<HTMLDivElement, ScrollBarProps>(
  ({ className, orientation = "vertical", ...props }, ref) => (
    <div
      ref={ref}
      aria-orientation={orientation}
      className={cn(
        "flex touch-none select-none transition-colors",
        orientation === "vertical" && "h-full w-8 border-l border-l-transparent p-1",
        orientation === "horizontal" && "h-8 flex-col border-t border-t-transparent p-1",
        className,
      )}
      {...props}
    />
  ),
);
ScrollBar.displayName = "ScrollBar";

export interface ScrollAreaProps extends React.HTMLAttributes<HTMLDivElement> {
  viewportClassName?: string;
}

export const ScrollArea = React.forwardRef<HTMLDivElement, ScrollAreaProps>(
  ({ className, children, viewportClassName, ...props }, ref) => (
    <div ref={ref} className={cn("relative overflow-hidden", className)} {...props}>
      <div
        className={cn(
          "size-full overflow-auto [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--color-primary)_22%,transparent)_transparent]",
          "[&::-webkit-scrollbar]:size-6 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-line hover:[&::-webkit-scrollbar-thumb]:bg-secondary/40",
          viewportClassName,
        )}
      >
        {children}
      </div>
    </div>
  ),
);
ScrollArea.displayName = "ScrollArea";
