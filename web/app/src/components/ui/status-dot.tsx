import type * as React from "react";
import { cn } from "@/lib/utils";

export type StatusDotVariant = "neutral" | "success" | "warning" | "danger" | "info";

const dotColors: Record<StatusDotVariant, string> = {
  neutral: "bg-secondary/60",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
  info: "bg-sky-500",
};

export interface StatusDotProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: StatusDotVariant;
  pulse?: boolean;
}

export function StatusDot({
  variant = "neutral",
  pulse = false,
  className,
  ...props
}: StatusDotProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-6 shrink-0 rounded-full",
        dotColors[variant],
        pulse && "animate-pulse",
        className,
      )}
      {...props}
    />
  );
}
