import { Check, ChevronDown } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

interface SelectContextType {
  value?: string;
  onValueChange?: (value: string) => void;
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  contentRef: React.RefObject<HTMLDivElement | null>;
  selectedLabel?: React.ReactNode;
  setSelectedEntry: React.Dispatch<
    React.SetStateAction<{ value: string | undefined; label: React.ReactNode }>
  >;
}

const SelectContext = React.createContext<SelectContextType | null>(null);

function useSelect() {
  const context = React.useContext(SelectContext);
  if (!context) {
    throw new Error("Select components must be used within a <Select>");
  }
  return context;
}

export interface SelectItemDef {
  label: React.ReactNode;
  value: string | null;
}

export interface SelectProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
  disabled?: boolean;
  name?: string;
  className?: string;
  items?: readonly SelectItemDef[] | SelectItemDef[];
}

export function Select({
  value: controlledValue,
  defaultValue,
  onValueChange,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
  className,
  items,
}: SelectProps) {
  const [uncontrolledValue, setUncontrolledValue] = React.useState<string | undefined>(
    defaultValue,
  );
  const isValueControlled = controlledValue !== undefined;
  const value = isValueControlled ? controlledValue : uncontrolledValue;

  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isOpenControlled = controlledOpen !== undefined;
  const open = isOpenControlled ? controlledOpen : uncontrolledOpen;

  const [selectedEntry, setSelectedEntry] = React.useState<{
    value: string | undefined;
    label: React.ReactNode;
  }>({ value: undefined, label: null });
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  const matchedItemLabel = React.useMemo(() => {
    if (!items || value === undefined) return undefined;
    const found = items.find((item) => item.value === value);
    return found?.label;
  }, [items, value]);

  const resolvedLabel =
    matchedItemLabel ?? (selectedEntry.value === value ? selectedEntry.label : null);

  const setOpen = React.useCallback(
    (next: React.SetStateAction<boolean>) => {
      const resolved = typeof next === "function" ? next(open) : next;
      if (!isOpenControlled) {
        setUncontrolledOpen(resolved);
      }
      onOpenChange?.(resolved);
    },
    [isOpenControlled, open, onOpenChange],
  );

  const handleValueChange = React.useCallback(
    (nextValue: string) => {
      if (!isValueControlled) {
        setUncontrolledValue(nextValue);
      }
      onValueChange?.(nextValue);
      setOpen(false);
    },
    [isValueControlled, onValueChange, setOpen],
  );

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || contentRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      const container = contentRef.current;
      if (!container) return;
      const options = Array.from(
        container.querySelectorAll<HTMLElement>('[role="option"]:not([data-disabled])'),
      );
      if (options.length === 0) return;

      const activeIdx = options.indexOf(document.activeElement as HTMLElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = activeIdx >= 0 ? (activeIdx + 1) % options.length : 0;
        options[next]?.focus();
        options[next]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = activeIdx >= 0 ? (activeIdx - 1 + options.length) % options.length : options.length - 1;
        options[prev]?.focus();
        options[prev]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Home") {
        e.preventDefault();
        options[0]?.focus();
        options[0]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "End") {
        e.preventDefault();
        options[options.length - 1]?.focus();
        options[options.length - 1]?.scrollIntoView({ block: "nearest" });
      } else if ((e.key === "Enter" || e.key === " ") && activeIdx >= 0) {
        e.preventDefault();
        options[activeIdx]?.click();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, setOpen]);

  return (
    <SelectContext.Provider
      value={{
        value,
        onValueChange: handleValueChange,
        open,
        setOpen,
        triggerRef,
        contentRef,
        selectedLabel: resolvedLabel,
        setSelectedEntry,
      }}
    >
      <div className={cn("relative inline-block text-left", className)}>{children}</div>
    </SelectContext.Provider>
  );
}

export interface SelectTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

export const SelectTrigger = React.forwardRef<HTMLButtonElement, SelectTriggerProps>(
  ({ className, children, disabled, ...props }, forwardedRef) => {
    const { open, setOpen, triggerRef } = useSelect();

    React.useImperativeHandle(forwardedRef, () => triggerRef.current as HTMLButtonElement);

    return (
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
            requestAnimationFrame(() => {
              const container = document.querySelector('[role="listbox"][aria-hidden="false"]');
              const selected =
                container?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') ??
                container?.querySelector<HTMLElement>('[role="option"]:not([data-disabled])');
              selected?.focus();
              selected?.scrollIntoView({ block: "nearest" });
            });
          }
        }}
        className={cn(
          "flex h-36 w-full items-center justify-between gap-8 rounded-md border border-input bg-field px-12 py-8 text-sm text-foreground shadow-xs transition-colors",
          "focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring",
          "disabled:cursor-not-allowed disabled:opacity-50",
          open && "border-ring ring-1 ring-ring",
          className,
        )}
        {...props}
      >
        {children}
        <ChevronDown
          className={cn(
            "size-14 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>
    );
  },
);
SelectTrigger.displayName = "SelectTrigger";

export interface SelectValueProps {
  placeholder?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

export function SelectValue({ placeholder, className, children }: SelectValueProps) {
  const { value, selectedLabel } = useSelect();
  const display =
    children ?? selectedLabel ?? (value !== undefined && value !== "" ? value : placeholder);

  const isPlaceholder = display === placeholder || (!display && !value);
  const shouldTruncate =
    !className?.includes("overflow-visible") && !className?.includes("whitespace-nowrap");

  return (
    <span
      className={cn(
        shouldTruncate ? "block min-w-0 flex-1 text-left truncate" : "inline-block whitespace-nowrap",
        isPlaceholder && "text-placeholder",
        className,
      )}
    >
      {display}
    </span>
  );
}

export interface SelectContentProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "end" | "center";
  side?: "top" | "bottom" | "auto";
}

export interface SelectPositionInput {
  rect: Pick<DOMRect, "top" | "bottom" | "left" | "right" | "width">;
  viewportWidth: number;
  viewportHeight: number;
  contentWidth: number;
  contentHeight: number;
  align: "start" | "end" | "center";
  side: "top" | "bottom" | "auto";
}

export interface SelectPositionResult {
  placement: "top" | "bottom";
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  minWidth: number;
  maxHeight: number;
}

/** Computes viewport-clamped fixed coordinates and opening direction for SelectContent. */
export function computeSelectPosition({
  rect,
  viewportWidth,
  viewportHeight,
  contentWidth,
  contentHeight,
  align,
  side,
}: SelectPositionInput): SelectPositionResult {
  const edgePadding = 8;
  const spaceBelow = Math.max(0, viewportHeight - rect.bottom - edgePadding);
  const spaceAbove = Math.max(0, rect.top - edgePadding);
  const measuredHeight = Math.min(280, Math.max(140, contentHeight || 200));

  let placement: "bottom" | "top";
  if (side === "top") {
    placement = "top";
  } else if (side === "bottom") {
    placement = "bottom";
  } else {
    const threshold = Math.min(measuredHeight, 200);
    placement = spaceBelow < threshold && spaceAbove > spaceBelow ? "top" : "bottom";
  }

  const availableVertical = placement === "bottom" ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(120, Math.min(280, availableVertical - 8));

  let left: number | undefined;
  let right: number | undefined;
  if (align === "end") {
    const preferredRight = viewportWidth - rect.right;
    const maxRight = Math.max(edgePadding, viewportWidth - contentWidth - edgePadding);
    right = Math.round(Math.max(edgePadding, Math.min(preferredRight, maxRight)));
  } else if (align === "center") {
    const centered = rect.left + rect.width / 2 - contentWidth / 2;
    left = Math.round(
      Math.max(edgePadding, Math.min(centered, viewportWidth - contentWidth - edgePadding)),
    );
  } else {
    left = Math.round(
      Math.max(edgePadding, Math.min(rect.left, viewportWidth - contentWidth - edgePadding)),
    );
  }

  return {
    placement,
    top: placement === "bottom" ? Math.round(rect.bottom + 6) : undefined,
    bottom: placement === "top" ? Math.round(viewportHeight - rect.top + 6) : undefined,
    left,
    right,
    minWidth: Math.round(rect.width),
    maxHeight: Math.round(maxHeight),
  };
}

export const SelectContent = React.forwardRef<HTMLDivElement, SelectContentProps>(
  ({ className, children, align = "start", side = "auto", style, ...props }, forwardedRef) => {
    const { open, contentRef, triggerRef } = useSelect();
    const [mounted, setMounted] = React.useState(false);
    const [coords, setCoords] = React.useState<{
      top?: number;
      bottom?: number;
      left?: number;
      right?: number;
      minWidth?: number;
      maxHeight?: number;
    }>({});

    React.useEffect(() => {
      setMounted(true);
    }, []);

    React.useImperativeHandle(forwardedRef, () => contentRef.current as HTMLDivElement);

    React.useLayoutEffect(() => {
      if (!open) return;
      const trigger = triggerRef.current;
      if (!trigger) return;

      const updatePosition = () => {
        const rect = trigger.getBoundingClientRect();
        const pos = computeSelectPosition({
          rect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          contentWidth: contentRef.current?.offsetWidth || Math.max(rect.width, 160),
          contentHeight: contentRef.current?.scrollHeight || 200,
          align,
          side,
        });
        const dialogHost = trigger.closest(
          "[data-slot='dialog-content'], [role='dialog']",
        ) as HTMLElement | null;
        if (dialogHost) {
          const cs = window.getComputedStyle(dialogHost);
          const hasContainingBlock =
            cs.transform !== "none" ||
            cs.filter !== "none" ||
            cs.backdropFilter !== "none" ||
            cs.perspective !== "none" ||
            cs.willChange === "transform";
          if (hasContainingBlock) {
            const hostRect = dialogHost.getBoundingClientRect();
            if (pos.top !== undefined) pos.top = Math.round(pos.top - hostRect.top);
            if (pos.bottom !== undefined) {
              pos.bottom = Math.round(pos.bottom - (window.innerHeight - hostRect.bottom));
            }
            if (pos.left !== undefined) pos.left = Math.round(pos.left - hostRect.left);
            if (pos.right !== undefined) {
              pos.right = Math.round(pos.right - (window.innerWidth - hostRect.right));
            }
          }
        }
        setCoords(pos);
      };

      updatePosition();
      const raf = requestAnimationFrame(updatePosition);
      window.addEventListener("resize", updatePosition);
      window.addEventListener("scroll", updatePosition, true);
      return () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", updatePosition);
        window.removeEventListener("scroll", updatePosition, true);
      };
    }, [open, side, align, triggerRef, contentRef]);

    const isWFull = className?.includes("w-full");
    const sanitizedClassName = className ? className.replace(/\bw-full\b/g, "").trim() : "";

    const contentNode = (
      <div
        ref={contentRef}
        role="listbox"
        aria-hidden={!open}
        style={{
          position: "fixed",
          top: coords.top,
          bottom: coords.bottom,
          left: coords.left,
          right: coords.right,
          minWidth: coords.minWidth,
          maxWidth: "min(calc(100vw - 16px), 480px)",
          width: isWFull ? coords.minWidth : style?.width ?? "max-content",
          ...style,
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className={cn(
          "pointer-events-auto z-[99999] min-w-[8rem] max-w-[calc(100vw-16px)] overflow-hidden rounded-md border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg dark:shadow-[0_14px_32px_-4px_rgba(0,0,0,0.55)]",
          open ? "block animate-in fade-in-0 zoom-in-95" : "hidden",
          sanitizedClassName,
        )}
        {...props}
      >
        <div
          style={coords.maxHeight ? { maxHeight: `${coords.maxHeight}px` } : undefined}
          className="max-h-[260px] overflow-y-auto overflow-x-hidden p-2 flex flex-col gap-2 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--color-primary)_20%,transparent)_transparent]"
        >
          {children}
        </div>
      </div>
    );

    if (mounted && typeof document !== "undefined") {
      const portalTarget =
        triggerRef.current?.closest("[data-slot='dialog-content'], [role='dialog']") ??
        document.body;
      return createPortal(contentNode, portalTarget);
    }
    return contentNode;
  },
);
SelectContent.displayName = "SelectContent";

export interface SelectItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  disabled?: boolean;
}

export const SelectItem = React.forwardRef<HTMLDivElement, SelectItemProps>(
  ({ className, children, value: itemValue, disabled, onClick, ...props }, ref) => {
    const { value, onValueChange, setSelectedEntry } = useSelect();
    const isSelected = value === itemValue;

    React.useEffect(() => {
      if (isSelected) {
        setSelectedEntry({ value: itemValue, label: children });
      }
    }, [isSelected, itemValue, children, setSelectedEntry]);

    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: handled by custom select container
      // biome-ignore lint/a11y/useFocusableInteractive: handled by custom select container
      <div
        ref={ref}
        role="option"
        tabIndex={-1}
        aria-selected={isSelected}
        data-disabled={disabled ? "" : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (disabled) return;
          onValueChange?.(itemValue);
          onClick?.(e);
        }}
        className={cn(
          "relative flex w-full cursor-pointer select-none items-center rounded-sm py-6 pl-28 pr-12 text-sm outline-none transition-colors",
          "hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
          isSelected && "bg-accent/70 font-medium text-foreground",
          disabled && "pointer-events-none opacity-50",
          className,
        )}
        {...props}
      >
        <span className="absolute left-8 flex size-14 items-center justify-center">
          {isSelected && <Check className="size-14 text-foreground stroke-[2.5]" />}
        </span>
        <span className="truncate">{children}</span>
      </div>
    );
  },
);
SelectItem.displayName = "SelectItem";

export function SelectGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-2 py-2", className)} {...props} />;
}

export function SelectLabel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "px-8 py-4 text-xs font-semibold uppercase text-muted-foreground tracking-wider",
        className,
      )}
      {...props}
    />
  );
}

export function SelectSeparator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("-mx-4 my-4 h-[1px] bg-line", className)} {...props} />;
}
