import {
  Select,
  SelectContent,
  SelectEmpty,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectItemIndicator,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface UiSdkSelectProps {
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (value: string) => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  name?: string;
  placeholder?: string;
  items?: readonly UiSdkSelectOption[];
  children?: React.ReactNode;
}

/**
 * Accessible Select powered by Vercel Labs UI SDK (@ui-sdk/react/select).
 * Uses native top-layer popovers so selections work reliably inside UiSdkModal
 * without inert blocking, clipping, or full-screen width expansion.
 */
export function UiSdkSelect({
  value,
  defaultValue,
  onValueChange,
  open,
  defaultOpen,
  onOpenChange,
  disabled,
  name,
  placeholder,
  items,
  children,
}: UiSdkSelectProps) {
  const mappedItems = React.useMemo(
    () => items?.map((item) => ({ value: item.value, label: item.label, disabled: item.disabled })),
    [items],
  );

  // Treat empty string as null so placeholder displays cleanly when unset
  const normalizedValue = value === "" ? null : value;
  const normalizedDefault = defaultValue === "" ? null : defaultValue;

  return (
    <Select
      value={normalizedValue}
      defaultValue={normalizedDefault}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next);
      }}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      disabled={disabled}
      name={name}
      placeholder={placeholder}
      items={mappedItems}
    >
      {children}
    </Select>
  );
}

export interface UiSdkSelectTriggerProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "value" | "defaultValue" | "onChange"
  > {
  variant?: "default" | "flush" | "compact";
}

export function UiSdkSelectTrigger({
  className,
  children,
  disabled,
  variant = "default",
  ...props
}: UiSdkSelectTriggerProps) {
  return (
    <SelectTrigger
      disabled={disabled}
      className={cn(
        variant === "flush"
          ? "flex h-full min-w-0 items-center justify-between gap-6 px-10 text-caption text-foreground outline-none transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          : variant === "compact"
            ? "inline-flex h-22 w-auto shrink-0 items-center justify-between gap-6 whitespace-nowrap rounded-control border border-input bg-field px-8 text-[11px] font-medium text-foreground shadow-2xs transition-colors cursor-pointer hover:border-line-focus/70 hover:bg-subtle/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[open]:border-ring data-[open]:ring-1 data-[open]:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            : "flex h-32 w-full min-w-0 items-center justify-between gap-8 rounded-md border border-input bg-field px-10 py-6 text-sm text-foreground shadow-xs transition-colors cursor-pointer hover:border-line-focus/70 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[open]:border-ring data-[open]:ring-1 data-[open]:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="size-12 shrink-0 text-secondary transition-transform duration-150 [[data-open]>&]:rotate-180" />
    </SelectTrigger>
  );
}

export interface UiSdkSelectValueProps {
  placeholder?: string;
  className?: string;
  children?: React.ReactNode;
}

export function UiSdkSelectValue({ placeholder, className, children }: UiSdkSelectValueProps) {
  return (
    <SelectValue
      placeholder={placeholder}
      className={cn(
        "block min-w-0 flex-1 truncate text-left data-[placeholder]:text-placeholder",
        className,
      )}
    >
      {children}
    </SelectValue>
  );
}

export interface UiSdkSelectContentProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
  sideOffset?: number;
  children?: React.ReactNode;
}

export function UiSdkSelectContent({
  className,
  align = "start",
  side = "bottom",
  sideOffset = 6,
  children,
  ...props
}: UiSdkSelectContentProps) {
  return (
    <SelectContent
      align={align}
      side={side}
      sideOffset={sideOffset}
      collisionPadding={8}
      className={cn(
        "m-0 z-[99999] w-max min-w-[max(var(--anchor-width,8rem),8rem)] max-w-[min(calc(100vw-16px),420px)] max-h-[min(var(--available-height,280px),280px)] overflow-y-auto overflow-x-hidden",
        "rounded-md border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg outline-none",
        "dark:shadow-[0_14px_32px_-4px_rgba(0,0,0,0.55)]",
        "flex flex-col gap-1",
        className,
      )}
      {...props}
    >
      {children}
    </SelectContent>
  );
}

export interface UiSdkSelectItemProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "value" | "onSelect"> {
  value: string;
  label?: string;
  disabled?: boolean;
}

export function UiSdkSelectItem({
  value,
  label,
  disabled,
  className,
  children,
  ...props
}: UiSdkSelectItemProps) {
  const resolvedLabel = label ?? (typeof children === "string" ? children : undefined);
  return (
    <SelectItem
      value={value}
      label={resolvedLabel}
      disabled={disabled}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center rounded-sm py-6 pl-28 pr-12 text-xs outline-none transition-colors",
        "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground hover:bg-accent hover:text-accent-foreground",
        "data-[selected]:bg-accent/70 data-[selected]:font-medium data-[selected]:text-foreground",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <SelectItemIndicator className="absolute left-8 flex size-14 items-center justify-center">
        <Check className="size-13 text-foreground stroke-[2.5]" />
      </SelectItemIndicator>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </SelectItem>
  );
}

export function UiSdkSelectGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <SelectGroup className={cn("flex flex-col gap-1", className)} {...props} />;
}

export function UiSdkSelectGroupLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <SelectGroupLabel
      className={cn(
        "px-8 py-4 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkSelectSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <SelectSeparator className={cn("my-2 h-px bg-border/80", className)} {...props} />;
}

export function UiSdkSelectEmpty({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <SelectEmpty
      className={cn("px-10 py-8 text-center text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}
