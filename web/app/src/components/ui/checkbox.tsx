import { Check, Minus } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export type CheckedState = boolean | "indeterminate";

export interface CheckboxProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "value" | "onChange" | "defaultChecked"
  > {
  checked?: CheckedState;
  defaultChecked?: CheckedState;
  onCheckedChange?: (checked: CheckedState) => void;
}

export const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(
  (
    {
      className,
      checked: controlledChecked,
      defaultChecked = false,
      onCheckedChange,
      disabled = false,
      onClick,
      onKeyDown,
      ...props
    },
    ref,
  ) => {
    const isControlled = controlledChecked !== undefined;
    const [internalChecked, setInternalChecked] = React.useState<CheckedState>(defaultChecked);
    const checked = isControlled ? controlledChecked : internalChecked;

    const toggle = React.useCallback(() => {
      if (disabled) return;
      const nextChecked = checked === true ? false : true;
      if (!isControlled) {
        setInternalChecked(nextChecked);
      }
      onCheckedChange?.(nextChecked);
    }, [checked, disabled, isControlled, onCheckedChange]);

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      toggle();
      onClick?.(e);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        toggle();
      }
      onKeyDown?.(e);
    };

    const isChecked = checked === true;
    const isIndeterminate = checked === "indeterminate";

    return (
      <button
        ref={ref}
        type="button"
        role="checkbox"
        aria-checked={isIndeterminate ? "mixed" : isChecked}
        data-state={
          isIndeterminate ? "indeterminate" : isChecked ? "checked" : "unchecked"
        }
        disabled={disabled}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={cn(
          "peer size-16 shrink-0 rounded-[4px] border border-line bg-card transition-all duration-150 ease-out motion-reduce:transition-none cursor-pointer",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus",
          "disabled:cursor-not-allowed disabled:opacity-50",
          (isChecked || isIndeterminate) && "border-action bg-action text-on-action",
          className,
        )}
        {...props}
      >
        <span className="flex items-center justify-center text-current">
          {isChecked && <Check className="size-12 stroke-[3]" />}
          {isIndeterminate && <Minus className="size-12 stroke-[3]" />}
        </span>
      </button>
    );
  },
);
Checkbox.displayName = "Checkbox";
