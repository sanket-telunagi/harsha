import { Button as BaseButton } from "@base-ui/react/button";
import type * as React from "react";
import { cn } from "@/lib/utils";

export type UiSdkButtonVariant = "default" | "outline" | "secondary" | "ghost";
export type UiSdkButtonSize = "sm" | "md" | "lg";

const variants: Record<UiSdkButtonVariant, string> = {
  default:
    "bg-action text-on-action border border-transparent hover:bg-action-hover active:scale-[0.98]",
  outline:
    "border border-line-strong bg-field text-primary hover:bg-subtle active:scale-[0.98]",
  secondary:
    "bg-subtle text-primary border border-line hover:bg-line/60 active:scale-[0.98]",
  ghost:
    "bg-transparent text-secondary hover:bg-subtle hover:text-primary active:scale-[0.98]",
};

const sizes: Record<UiSdkButtonSize, string> = {
  sm: "h-28 gap-6 px-10 text-label [&_svg:not([class*='size-'])]:size-14",
  md: "h-32 gap-6 px-12 text-label [&_svg:not([class*='size-'])]:size-14",
  lg: "h-36 gap-8 px-16 text-body [&_svg:not([class*='size-'])]:size-16",
};

export interface UiSdkButtonProps extends React.ComponentProps<typeof BaseButton> {
  variant?: UiSdkButtonVariant;
  size?: UiSdkButtonSize;
}

export function UiSdkButton({
  className,
  variant = "default",
  size = "md",
  type = "button",
  ...props
}: UiSdkButtonProps) {
  const baseClass = cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md font-sans font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
    variants[variant],
    sizes[size],
  );
  return (
    <BaseButton
      type={type}
      className={
        typeof className === "function"
          ? (state) => cn(baseClass, className(state))
          : cn(baseClass, className)
      }
      {...props}
    />
  );
}
