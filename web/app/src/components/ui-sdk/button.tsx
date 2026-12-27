import { Button as BaseButton } from "@ui-sdk/react/button";
import type * as React from "react";
import { cn } from "@/lib/utils";

export type UiSdkButtonVariant = "default" | "outline" | "secondary" | "ghost";
export type UiSdkButtonSize = "sm" | "md" | "lg";

const variants: Record<UiSdkButtonVariant, string> = {
  default:
    "bg-[#171717] text-[#fafafa] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] hover:bg-[#171717]/90 focus-visible:ring-[#a3a3a3]/50 dark:bg-[#e5e5e5] dark:text-[#171717] dark:hover:bg-[#e5e5e5]/90 dark:focus-visible:ring-[#737373]/50",
  outline:
    "border border-[#e5e5e5] bg-transparent text-[#0a0a0a] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] hover:bg-[#f5f5f5] hover:text-[#0a0a0a] focus-visible:border-[#a3a3a3] focus-visible:ring-[#a3a3a3]/50 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa] dark:hover:bg-white/[0.09] dark:hover:text-[#fafafa] dark:focus-visible:border-[#737373] dark:focus-visible:ring-[#737373]/50",
  secondary:
    "bg-[#f5f5f5] text-[#171717] hover:bg-[#f5f5f5]/80 focus-visible:ring-[#a3a3a3]/50 dark:bg-white/10 dark:text-[#fafafa] dark:hover:bg-white/15 dark:focus-visible:ring-[#737373]/50",
  ghost:
    "bg-transparent text-[#0a0a0a] hover:bg-[#f5f5f5] focus-visible:ring-[#a3a3a3]/50 dark:text-[#fafafa] dark:hover:bg-white/10 dark:focus-visible:ring-[#737373]/50",
};

const sizes: Record<UiSdkButtonSize, string> = {
  sm: "h-[32px] gap-[6px] px-[12px] text-[13px] leading-[18px] [&_svg:not([class*='size-'])]:size-[14px]",
  md: "h-[36px] gap-[8px] px-[16px] text-[14px] leading-[20px] [&_svg:not([class*='size-'])]:size-[15px]",
  lg: "h-[40px] gap-[8px] px-[20px] text-[14px] leading-[20px] [&_svg:not([class*='size-'])]:size-[16px]",
};

export interface UiSdkButtonProps extends React.ComponentProps<typeof BaseButton> {
  variant?: UiSdkButtonVariant;
  size?: UiSdkButtonSize;
}

/**
 * Accessible Button powered by Vercel Labs UI SDK (@ui-sdk/react/button),
 * styled to match the shadcn login-05 neutral system.
 */
export function UiSdkButton({
  className,
  variant = "default",
  size = "md",
  type = "button",
  ...props
}: UiSdkButtonProps) {
  const baseClass = cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[6px] font-[family-name:var(--font-geist)] font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow] outline-none select-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 data-[pending]:pointer-events-none data-[pending]:opacity-70 [&_svg]:pointer-events-none [&_svg]:shrink-0",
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
