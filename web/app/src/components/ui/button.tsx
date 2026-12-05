import * as React from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant =
  | "default"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "run"
  | "gloss";
export type ButtonSize = "xs" | "sm" | "md" | "lg" | "icon" | "icon-sm" | "icon-xs";

const variants: Record<ButtonVariant, string> = {
  default:
    "btn-gloss-primary text-on-action disabled:bg-action-disabled disabled:text-on-action-disabled",
  secondary: "btn-gloss-subtle text-primary border border-line/80",
  outline:
    "border border-line/80 bg-canvas/90 backdrop-blur-xs text-primary hover:bg-subtle/80 shadow-2xs",
  ghost: "text-secondary hover:bg-subtle/80 hover:text-primary",
  destructive: "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40 border border-transparent",
  run: "bg-gradient-to-b from-[#22c55e] to-[#16a34a] text-white shadow-2xs hover:brightness-105 border border-emerald-400/30",
  gloss: "btn-gloss-primary",
};

const sizes: Record<ButtonSize, string> = {
  xs: "h-24 gap-4 px-8 text-caption rounded-lg [&_svg:not([class*='size-'])]:size-12",
  sm: "h-28 gap-6 px-10 text-label rounded-lg [&_svg:not([class*='size-'])]:size-14",
  md: "h-32 gap-6 px-12 text-label rounded-xl [&_svg:not([class*='size-'])]:size-14",
  lg: "h-38 gap-8 px-16 text-body rounded-xl [&_svg:not([class*='size-'])]:size-16",
  icon: "size-28 justify-center p-0 rounded-lg [&_svg:not([class*='size-'])]:size-14",
  "icon-sm": "size-24 justify-center p-0 rounded-md [&_svg:not([class*='size-'])]:size-13",
  "icon-xs": "size-20 justify-center p-0 rounded-md [&_svg:not([class*='size-'])]:size-11",
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-control font-medium transition-colors cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus",
        "disabled:pointer-events-none disabled:opacity-50",
        "[&_svg]:shrink-0 [&_svg]:pointer-events-none",
        "[&>[data-icon=inline-start]]:-ml-1 [&>[data-icon=inline-end]]:-mr-1",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
