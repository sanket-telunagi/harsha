import * as React from "react";
import { cn } from "@/lib/utils";

export type ToggleVariant = "default" | "outline";
export type ToggleSize = "default" | "sm" | "lg";

export interface ToggleProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  variant?: ToggleVariant;
  size?: ToggleSize;
}

const toggleVariants: Record<ToggleVariant, string> = {
  default: "bg-transparent hover:bg-subtle hover:text-primary",
  outline: "border border-line bg-transparent hover:bg-subtle hover:text-primary",
};

const toggleSizes: Record<ToggleSize, string> = {
  default: "h-32 px-12 text-label",
  sm: "h-28 px-8 text-caption",
  lg: "h-36 px-16 text-body",
};

export const Toggle = React.forwardRef<HTMLButtonElement, ToggleProps>(
  (
    {
      className,
      pressed: controlledPressed,
      defaultPressed = false,
      onPressedChange,
      variant = "default",
      size = "default",
      disabled = false,
      onClick,
      ...props
    },
    ref,
  ) => {
    const isControlled = controlledPressed !== undefined;
    const [internalPressed, setInternalPressed] = React.useState(defaultPressed);
    const pressed = isControlled ? controlledPressed : internalPressed;

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      const nextPressed = !pressed;
      if (!isControlled) {
        setInternalPressed(nextPressed);
      }
      onPressedChange?.(nextPressed);
      onClick?.(e);
    };

    return (
      <button
        ref={ref}
        type="button"
        aria-pressed={pressed}
        data-state={pressed ? "on" : "off"}
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "inline-flex items-center justify-center rounded-control font-medium text-secondary transition-colors cursor-pointer",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus",
          "disabled:pointer-events-none disabled:opacity-50",
          toggleVariants[variant],
          toggleSizes[size],
          pressed && "bg-subtle text-primary font-semibold border-line",
          className,
        )}
        {...props}
      />
    );
  },
);
Toggle.displayName = "Toggle";
