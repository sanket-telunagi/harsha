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
    | "cream"
    | "gray"
    | "brown"
    | "orange"
    | "yellow"
    | "lime"
    | "green"
    | "teal"
    | "blue"
    | "indigo"
    | "pink"
    | "red";
  /** Use full-pill radius instead of the default compact rounded-md tag shape. */
  pill?: boolean;
  size?: "sm" | "md";
}

const badgeSizes: Record<NonNullable<BadgeProps["size"]>, string> = {
  sm: "min-h-[20px] gap-[5px] px-[8px] py-[2px] text-[11px] leading-[14px]",
  md: "min-h-[24px] gap-[6px] px-[10px] py-[3px] text-[12px] leading-[16px]",
};

const badgeVariants: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-action text-on-action border-transparent",
  secondary: "bg-field text-primary border-line-strong",
  outline: "bg-field text-primary border-line-strong",
  good: "pastel-pill-sage",
  warn: "pastel-pill-amber",
  bad: "pastel-pill-blush",
  info: "pastel-pill-cyan",
  purple: "pastel-pill-purple",
  lavender: "pastel-pill-lavender",
  sage: "pastel-pill-sage",
  cyan: "pastel-pill-cyan",
  amber: "pastel-pill-amber",
  blush: "pastel-pill-blush",
  cream: "pastel-pill-cream",
  gray: "pastel-pill-gray",
  brown: "pastel-pill-brown",
  orange: "pastel-pill-orange",
  yellow: "pastel-pill-yellow",
  lime: "pastel-pill-lime",
  green: "pastel-pill-green",
  teal: "pastel-pill-teal",
  blue: "pastel-pill-blue",
  indigo: "pastel-pill-indigo",
  pink: "pastel-pill-pink",
  red: "pastel-pill-red",
};

export function Badge({
  className,
  variant = "default",
  pill = false,
  size = "md",
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center border font-medium tabular-nums whitespace-nowrap align-middle",
        pill ? "rounded-full" : "rounded-md",
        badgeSizes[size],
        badgeVariants[variant],
        className,
      )}
      {...props}
    />
  );
}
