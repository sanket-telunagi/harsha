import type * as React from "react";
import { cn } from "@/lib/utils";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?:
    | "default"
    | "secondary"
    | "outline"
    | "good"
    | "warn"
    | "bad"
    | "info"
    | "purple"
    | "lavender"
    | "sage"
    | "cyan"
    | "amber"
    | "blush"
    | "cream";
}

const badgeVariants: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-action text-on-action border border-transparent",
  secondary: "bg-subtle text-secondary border border-line",
  outline: "border border-line-strong text-primary bg-transparent",
  good: "pastel-pill-sage",
  warn: "pastel-pill-amber",
  bad: "pastel-pill-blush",
  info: "pastel-pill-cyan",
  purple: "pastel-pill-lavender",
  lavender: "pastel-pill-lavender",
  sage: "pastel-pill-sage",
  cyan: "pastel-pill-cyan",
  amber: "pastel-pill-amber",
  blush: "pastel-pill-blush",
  cream: "pastel-pill-cream",
};

export function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-4 rounded-full px-7 py-1 text-[11px] leading-[14px] font-medium tabular-nums whitespace-nowrap",
        badgeVariants[variant],
        className,
      )}
      {...props}
    />
  );
}
