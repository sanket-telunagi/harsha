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
  default: "bg-action text-on-action shadow-2xs",
  secondary: "bg-subtle text-secondary border border-line",
  outline: "border border-line text-primary",
  good: "pastel-pill-sage shadow-2xs",
  warn: "pastel-pill-amber shadow-2xs",
  bad: "pastel-pill-blush shadow-2xs",
  info: "pastel-pill-cyan shadow-2xs",
  purple: "pastel-pill-lavender shadow-2xs",
  lavender: "pastel-pill-lavender shadow-2xs",
  sage: "pastel-pill-sage shadow-2xs",
  cyan: "pastel-pill-cyan shadow-2xs",
  amber: "pastel-pill-amber shadow-2xs",
  blush: "pastel-pill-blush shadow-2xs",
  cream: "pastel-pill-cream shadow-2xs",
};

export function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-4 rounded-full px-8 py-1.5 text-eyebrow font-medium transition-all",
        badgeVariants[variant],
        className,
      )}
      {...props}
    />
  );
}
