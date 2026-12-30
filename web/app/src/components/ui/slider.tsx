import * as React from "react";
import { cn } from "@/lib/utils";

export interface SliderProps {
  id?: string;
  className?: string;
  value?: number[] | number;
  defaultValue?: number[] | number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onValueChange?: (value: number[]) => void;
  name?: string;
  "aria-label"?: string;
}

export const Slider = React.forwardRef<HTMLDivElement, SliderProps>(
  (
    {
      className,
      value: controlledValue,
      defaultValue = [0],
      min = 0,
      max = 100,
      step = 1,
      disabled = false,
      onValueChange,
      "aria-label": ariaLabel = "Slider",
      ...props
    },
    ref,
  ) => {
    const isControlled = controlledValue !== undefined;
    const initialRaw = Array.isArray(defaultValue) ? defaultValue : [defaultValue];
    const [internalValue, setInternalValue] = React.useState<number[]>(initialRaw);

    const rawValues = isControlled
      ? Array.isArray(controlledValue)
        ? controlledValue
        : [controlledValue]
      : internalValue;

    const currentVal = Math.min(Math.max(rawValues[0] ?? min, min), max);
    const percentage = max > min ? ((currentVal - min) / (max - min)) * 100 : 0;

    const trackRef = React.useRef<HTMLDivElement>(null);
    const isDragging = React.useRef(false);

    const updateValue = React.useCallback(
      (newVal: number) => {
        const clamped = Math.min(Math.max(newVal, min), max);
        const stepped = Math.round((clamped - min) / step) * step + min;
        const finalVal = Number(stepped.toFixed(6));

        if (!isControlled) {
          setInternalValue([finalVal]);
        }
        onValueChange?.([finalVal]);
      },
      [min, max, step, isControlled, onValueChange],
    );

    const handlePointerMove = React.useCallback(
      (e: PointerEvent) => {
        if (!isDragging.current || !trackRef.current || disabled) return;
        const rect = trackRef.current.getBoundingClientRect();
        const clientX = e.clientX;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const val = min + ratio * (max - min);
        updateValue(val);
      },
      [min, max, disabled, updateValue],
    );

    const handlePointerUp = React.useCallback(() => {
      isDragging.current = false;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    }, [handlePointerMove]);

    const handlePointerDown = (e: React.PointerEvent) => {
      if (disabled) return;
      isDragging.current = true;
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);

      if (trackRef.current) {
        const rect = trackRef.current.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const val = min + ratio * (max - min);
        updateValue(val);
      }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (disabled) return;
      let nextVal = currentVal;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        nextVal = currentVal + step;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        nextVal = currentVal - step;
      } else if (e.key === "PageUp") {
        nextVal = currentVal + step * 10;
      } else if (e.key === "PageDown") {
        nextVal = currentVal - step * 10;
      } else if (e.key === "Home") {
        nextVal = min;
      } else if (e.key === "End") {
        nextVal = max;
      } else {
        return;
      }
      e.preventDefault();
      updateValue(nextVal);
    };

    return (
      <div
        ref={ref}
        className={cn(
          "relative flex w-full touch-none select-none items-center py-8",
          disabled && "opacity-50 pointer-events-none",
          className,
        )}
        {...props}
      >
        <div
          ref={trackRef}
          onPointerDown={handlePointerDown}
          className="relative h-6 w-full grow overflow-hidden rounded-full bg-subtle cursor-pointer"
        >
          <div
            className="h-full bg-action transition-[width] duration-75"
            style={{ width: `${percentage}%` }}
          />
        </div>
        <div
          role="slider"
          aria-label={ariaLabel}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={currentVal}
          aria-disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          onKeyDown={handleKeyDown}
          className={cn(
            "absolute block size-16 -translate-x-1/2 rounded-full border border-line bg-card shadow-sm cursor-grab active:cursor-grabbing",
            "transition-shadow focus-visible:outline-2 focus-visible:outline-line-focus focus-visible:outline-offset-2",
          )}
          style={{ left: `${percentage}%` }}
        />
      </div>
    );
  },
);
Slider.displayName = "Slider";
