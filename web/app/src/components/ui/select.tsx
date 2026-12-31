import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";
import { useDialogPortalContainer } from "./dialog";

const EMPTY_SELECT_VALUE = "__harsha_empty_select__";

const SelectMetaContext = React.createContext<{
  hasEmptyItem: boolean;
  fallbackContainer: HTMLElement | null;
}>({
  hasEmptyItem: false,
  fallbackContainer: null,
});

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
  value,
  defaultValue,
  onValueChange,
  open,
  defaultOpen = false,
  onOpenChange,
  children,
  disabled,
  name,
  className,
  items,
}: SelectProps) {
  const wrapperRef = React.useRef<HTMLDivElement | null>(null);
  const [fallbackContainer, setFallbackContainer] = React.useState<HTMLElement | null>(null);

  React.useLayoutEffect(() => {
    const dialog = wrapperRef.current?.closest<HTMLElement>("[role='dialog']") ?? null;
    if (dialog !== fallbackContainer) {
      setFallbackContainer(dialog);
    }
  }, [fallbackContainer]);

  const hasEmptyItem = React.useMemo(
    () => Boolean(items?.some((item) => item.value === "")),
    [items],
  );

  const mappedItems = React.useMemo(
    () =>
      items?.map((item) => ({
        value: item.value === "" ? EMPTY_SELECT_VALUE : item.value,
        label: typeof item.label === "string" ? item.label : item.value ?? "",
      })),
    [items],
  );

  const normalize = (v: string | undefined) =>
    v === "" ? (hasEmptyItem ? EMPTY_SELECT_VALUE : null) : v;

  const normalizedValue = normalize(value);
  const normalizedDefault = normalize(defaultValue);

  return (
    <SelectMetaContext.Provider value={{ hasEmptyItem, fallbackContainer }}>
      <BaseSelect.Root
        modal={false}
        value={normalizedValue}
        defaultValue={normalizedDefault}
        onValueChange={(next) => {
          if (next === null || next === undefined) return;
          onValueChange?.(next === EMPTY_SELECT_VALUE ? "" : String(next));
        }}
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
        disabled={disabled}
        name={name}
        items={mappedItems}
      >
        <div ref={wrapperRef} className={cn("relative inline-block text-left", className)}>
          {children}
        </div>
      </BaseSelect.Root>
    </SelectMetaContext.Provider>
  );
}

export interface SelectTriggerProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "defaultValue" | "onChange"> {
  asChild?: boolean;
}

export const SelectTrigger = React.forwardRef<HTMLButtonElement, SelectTriggerProps>(
  ({ className, children, disabled, asChild: _asChild, ...props }, ref) => (
    <BaseSelect.Trigger
      ref={ref}
      disabled={disabled}
      className={cn(
        "flex h-36 w-full items-center justify-between gap-8 rounded-md border border-input bg-field px-12 py-8 text-sm text-foreground shadow-xs transition-colors cursor-pointer",
        "hover:bg-subtle/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        "data-[popup-open]:border-ring data-[popup-open]:ring-1 data-[popup-open]:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="size-14 shrink-0 text-muted-foreground transition-transform duration-150 [[data-popup-open]>&]:rotate-180" />
    </BaseSelect.Trigger>
  ),
);
SelectTrigger.displayName = "SelectTrigger";

export interface SelectValueProps {
  placeholder?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

export function SelectValue({ placeholder, className, children }: SelectValueProps) {
  const shouldTruncate =
    !className?.includes("overflow-visible") && !className?.includes("whitespace-nowrap");

  return (
    <BaseSelect.Value
      placeholder={typeof placeholder === "string" ? placeholder : undefined}
      className={cn(
        shouldTruncate
          ? "block min-w-0 flex-1 text-left truncate"
          : "inline-block whitespace-nowrap",
        "data-[placeholder]:text-placeholder",
        className,
      )}
    >
      {children !== undefined ? () => children : undefined}
    </BaseSelect.Value>
  );
}

export interface SelectContentProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  align?: "start" | "end" | "center";
  side?: "top" | "bottom" | "auto";
  children?: React.ReactNode;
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
  ({ className, children, align = "start", side = "auto", style, ...props }, ref) => {
    const contextPortalContainer = useDialogPortalContainer();
    const { fallbackContainer } = React.useContext(SelectMetaContext);
    const portalContainer = contextPortalContainer ?? fallbackContainer;
    const sanitizedClassName = className ? className.replace(/\bw-full\b/g, "").trim() : "";
    const resolvedSide = side === "auto" ? undefined : side;

    return (
      <BaseSelect.Portal container={portalContainer ?? undefined}>
        <BaseSelect.Positioner
          positionMethod="fixed"
          align={align}
          side={resolvedSide}
          sideOffset={6}
          collisionPadding={8}
          alignItemWithTrigger={false}
          className="z-[99999] outline-none"
        >
          <BaseSelect.Popup
            ref={ref}
            style={style}
            className={cn(
              "pointer-events-auto min-w-[max(var(--anchor-width,128px),128px)] max-w-[min(calc(100vw-16px),480px)] max-h-[min(var(--available-height,260px),260px)] overflow-y-auto overflow-x-hidden",
              "rounded-md border border-border bg-popover p-6 text-sm text-popover-foreground shadow-lg dark:shadow-[0_14px_32px_-4px_rgba(0,0,0,0.55)] outline-none",
              "flex flex-col gap-2 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--color-primary)_20%,transparent)_transparent]",
              "transition-[opacity,transform] duration-120 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95",
              sanitizedClassName,
            )}
            {...props}
          >
            {children}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    );
  },
);
SelectContent.displayName = "SelectContent";

export interface SelectItemProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "value" | "onSelect"> {
  value: string;
  disabled?: boolean;
}

export const SelectItem = React.forwardRef<HTMLDivElement, SelectItemProps>(
  ({ className, children, value: itemValue, disabled, ...props }, ref) => {
    const { hasEmptyItem } = React.useContext(SelectMetaContext);
    const resolvedValue =
      itemValue === "" && hasEmptyItem ? EMPTY_SELECT_VALUE : itemValue;

    return (
      <BaseSelect.Item
        ref={ref}
        value={resolvedValue}
        label={typeof children === "string" ? children : undefined}
        disabled={disabled}
        className={cn(
          "relative flex w-full cursor-pointer select-none items-center rounded-sm py-6 pl-28 pr-12 text-sm outline-none transition-colors",
          "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground hover:bg-accent hover:text-accent-foreground",
          "data-[selected]:bg-accent/70 data-[selected]:font-medium data-[selected]:text-foreground",
          "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
          className,
        )}
        {...props}
      >
        <BaseSelect.ItemIndicator className="absolute left-8 flex size-14 items-center justify-center">
          <Check className="size-14 text-foreground stroke-[2.5]" />
        </BaseSelect.ItemIndicator>
        <BaseSelect.ItemText className="min-w-0 flex-1 truncate">{children}</BaseSelect.ItemText>
      </BaseSelect.Item>
    );
  },
);
SelectItem.displayName = "SelectItem";

export function SelectGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <BaseSelect.Group className={cn("flex flex-col gap-2 py-2", className)} {...props} />;
}

export function SelectLabel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <BaseSelect.GroupLabel
      className={cn(
        "px-8 py-4 text-xs font-semibold uppercase text-muted-foreground tracking-wider",
        className,
      )}
      {...props}
    />
  );
}

export function SelectSeparator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <BaseSelect.Separator className={cn("-mx-4 my-4 h-px bg-line", className)} {...props} />;
}
