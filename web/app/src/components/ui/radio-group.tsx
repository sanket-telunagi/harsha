import * as React from "react";
import { cn } from "@/lib/utils";

interface RadioGroupContextType {
  value?: string;
  onValueChange?: (val: string) => void;
  name?: string;
  disabled?: boolean;
}

const RadioGroupContext = React.createContext<RadioGroupContextType | null>(null);

export interface RadioGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  name?: string;
}

export const RadioGroup = React.forwardRef<HTMLDivElement, RadioGroupProps>(
  (
    {
      className,
      value: controlledValue,
      defaultValue,
      onValueChange,
      disabled = false,
      name,
      children,
      ...props
    },
    ref,
  ) => {
    const isControlled = controlledValue !== undefined;
    const [internalValue, setInternalValue] = React.useState<string | undefined>(defaultValue);
    const value = isControlled ? controlledValue : internalValue;

    const handleValueChange = React.useCallback(
      (val: string) => {
        if (!isControlled) {
          setInternalValue(val);
        }
        onValueChange?.(val);
      },
      [isControlled, onValueChange],
    );

    return (
      <RadioGroupContext.Provider
        value={{ value, onValueChange: handleValueChange, name, disabled }}
      >
        <div
          ref={ref}
          role="radiogroup"
          aria-disabled={disabled}
          className={cn("grid gap-8", className)}
          {...props}
        >
          {children}
        </div>
      </RadioGroupContext.Provider>
    );
  },
);
RadioGroup.displayName = "RadioGroup";

export interface RadioGroupItemProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  value: string;
}

export const RadioGroupItem = React.forwardRef<HTMLButtonElement, RadioGroupItemProps>(
  ({ className, value, disabled: itemDisabled, onClick, onKeyDown, ...props }, ref) => {
    const context = React.useContext(RadioGroupContext);
    if (!context) throw new Error("RadioGroupItem must be used within RadioGroup");

    const isSelected = context.value === value;
    const isDisabled = context.disabled || itemDisabled;

    const select = () => {
      if (!isDisabled) {
        context.onValueChange?.(value);
      }
    };

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      select();
      onClick?.(e);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        select();
      }
      onKeyDown?.(e);
    };

    return (
      <button
        ref={ref}
        type="button"
        role="radio"
        aria-checked={isSelected}
        disabled={isDisabled}
        tabIndex={isSelected ? 0 : -1}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={cn(
          "aspect-square size-16 rounded-full border border-line-strong bg-field text-primary transition-[border-color,background-color] cursor-pointer",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus",
          "disabled:cursor-not-allowed disabled:opacity-50",
          isSelected && "border-action",
          className,
        )}
        {...props}
      >
        <span className="flex items-center justify-center size-full">
          {isSelected && <span className="size-8 rounded-full bg-action" />}
        </span>
      </button>
    );
  },
);
RadioGroupItem.displayName = "RadioGroupItem";
