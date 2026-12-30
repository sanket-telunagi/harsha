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
    "bg-action text-on-action border border-transparent hover:bg-action-hover active:scale-[0.98] disabled:bg-action-disabled disabled:text-on-action-disabled",
  secondary:
    "bg-subtle text-primary border border-line hover:bg-line/60 active:scale-[0.98]",
  outline:
    "border border-line-strong bg-field text-primary hover:bg-subtle active:scale-[0.98]",
  ghost:
    "border border-transparent text-secondary hover:bg-subtle hover:text-primary active:scale-[0.98]",
  destructive:
    "bg-destructive/10 text-destructive hover:bg-destructive/18 border border-destructive/25 active:scale-[0.98]",
  run: "bg-emerald-600 text-white border border-emerald-700/40 hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950 dark:border-emerald-400/30 dark:hover:bg-emerald-400 active:scale-[0.98]",
  gloss:
    "bg-action text-on-action border border-transparent hover:bg-action-hover active:scale-[0.98]",
};

const sizes: Record<ButtonSize, string> = {
  xs: "h-24 gap-4 px-8 text-caption rounded-md [&_svg:not([class*='size-'])]:size-12",
  sm: "h-28 gap-6 px-10 text-label rounded-md [&_svg:not([class*='size-'])]:size-14",
  md: "h-32 gap-6 px-12 text-label rounded-md [&_svg:not([class*='size-'])]:size-14",
  lg: "h-36 gap-8 px-16 text-body rounded-md [&_svg:not([class*='size-'])]:size-16",
  icon: "size-28 justify-center p-0 rounded-md [&_svg:not([class*='size-'])]:size-14",
  "icon-sm": "size-24 justify-center p-0 rounded-md [&_svg:not([class*='size-'])]:size-13",
  "icon-xs": "size-20 justify-center p-0 rounded-md [&_svg:not([class*='size-'])]:size-12",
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
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md font-medium transition-[color,background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        "disabled:pointer-events-none disabled:opacity-50",
        "[&_svg]:shrink-0 [&_svg]:pointer-events-none",
        "[&>[data-icon=inline-start]]:-ml-2 [&>[data-icon=inline-end]]:-mr-2",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
