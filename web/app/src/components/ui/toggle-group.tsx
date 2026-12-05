import * as React from "react";
import { cn } from "@/lib/utils";
import type { ToggleSize, ToggleVariant } from "./toggle";

interface ToggleGroupContextType {
  type: "single" | "multiple";
  value: string | string[];
  onItemChange: (itemValue: string) => void;
  variant?: ToggleVariant;
  size?: ToggleSize;
  disabled?: boolean;
}

const ToggleGroupContext = React.createContext<ToggleGroupContextType | null>(null);

export interface ToggleGroupSingleProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "defaultValue" | "onChange"> {
  type: "single";
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  variant?: ToggleVariant;
  size?: ToggleSize;
  disabled?: boolean;
}

export interface ToggleGroupMultipleProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "defaultValue" | "onChange"> {
  type: "multiple";
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
  variant?: ToggleVariant;
  size?: ToggleSize;
  disabled?: boolean;
}

export type ToggleGroupProps = ToggleGroupSingleProps | ToggleGroupMultipleProps;

export const ToggleGroup = React.forwardRef<HTMLDivElement, ToggleGroupProps>(
  (
    {
      className,
      type,
      value: controlledValue,
      defaultValue,
      onValueChange,
      variant = "default",
      size = "default",
      disabled = false,
      children,
      ...props
    },
    ref,
  ) => {
    const isControlled = controlledValue !== undefined;
    const [internalValue, setInternalValue] = React.useState<string | string[]>(() => {
      if (defaultValue !== undefined) return defaultValue;
      return type === "multiple" ? [] : "";
    });

    const value = isControlled ? controlledValue : internalValue;

    const onItemChange = React.useCallback(
      (itemValue: string) => {
        if (type === "single") {
          const nextVal = value === itemValue ? "" : itemValue;
          if (!isControlled) {
            setInternalValue(nextVal);
          }
          (onValueChange as ((val: string) => void) | undefined)?.(nextVal);
        } else {
          const currentArray = Array.isArray(value) ? value : [];
          const exists = currentArray.includes(itemValue);
          const nextVal = exists
            ? currentArray.filter((v) => v !== itemValue)
            : [...currentArray, itemValue];
          if (!isControlled) {
            setInternalValue(nextVal);
          }
          (onValueChange as ((val: string[]) => void) | undefined)?.(nextVal);
        }
      },
      [type, value, isControlled, onValueChange],
    );

    return (
      <ToggleGroupContext.Provider value={{ type, value, onItemChange, variant, size, disabled }}>
        <div
          ref={ref}
          role="group"
          className={cn("inline-flex items-center gap-4", className)}
          {...props}
        >
          {children}
        </div>
      </ToggleGroupContext.Provider>
    );
  },
);
ToggleGroup.displayName = "ToggleGroup";

export interface ToggleGroupItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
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

export const ToggleGroupItem = React.forwardRef<HTMLButtonElement, ToggleGroupItemProps>(
  ({ className, value, onClick, disabled: itemDisabled, children, ...props }, ref) => {
    const context = React.useContext(ToggleGroupContext);
    if (!context) throw new Error("ToggleGroupItem must be used within ToggleGroup");

    const isSelected =
      context.type === "single"
        ? context.value === value
        : Array.isArray(context.value) && context.value.includes(value);

    const disabled = context.disabled || itemDisabled;

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      context.onItemChange(value);
      onClick?.(e);
    };

    return (
      <button
        ref={ref}
        type="button"
        aria-pressed={isSelected}
        data-state={isSelected ? "on" : "off"}
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "inline-flex items-center justify-center rounded-control font-medium text-secondary transition-colors cursor-pointer",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus",
          "disabled:pointer-events-none disabled:opacity-50",
          toggleVariants[context.variant || "default"],
          toggleSizes[context.size || "default"],
          isSelected && "bg-subtle text-primary font-semibold border border-line",
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);
ToggleGroupItem.displayName = "ToggleGroupItem";
