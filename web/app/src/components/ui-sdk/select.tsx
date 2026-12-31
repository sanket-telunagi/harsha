import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";
import { useDialogPortalContainer } from "../ui/dialog";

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

export function UiSdkSelect({
  value,
  defaultValue,
  onValueChange,
  open,
  defaultOpen,
  onOpenChange,
  disabled,
  name,
  items,
  children,
}: UiSdkSelectProps) {
  const mappedItems = React.useMemo(
    () => items?.map((item) => ({ value: item.value, label: item.label, disabled: item.disabled })),
    [items],
  );

  const normalizedValue = value === "" ? null : value;
  const normalizedDefault = defaultValue === "" ? null : defaultValue;

  return (
    <BaseSelect.Root
      value={normalizedValue}
      defaultValue={normalizedDefault}
      onValueChange={(next) => {
        if (next !== null && next !== undefined) onValueChange?.(String(next));
      }}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
      disabled={disabled}
      name={name}
      items={mappedItems}
    >
      {children}
    </BaseSelect.Root>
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
    <BaseSelect.Trigger
      disabled={disabled}
      className={cn(
        variant === "flush"
          ? "flex h-full min-w-0 items-center justify-between gap-6 px-10 text-caption text-foreground outline-none transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          : variant === "compact"
            ? "inline-flex h-24 w-auto shrink-0 items-center justify-between gap-6 whitespace-nowrap rounded-md border border-line-strong bg-field px-8 text-[12px] font-medium text-foreground transition-colors cursor-pointer hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus data-[popup-open]:border-line-focus disabled:cursor-not-allowed disabled:opacity-50"
            : "flex h-32 w-full min-w-0 items-center justify-between gap-8 rounded-md border border-line-strong bg-field px-10 py-6 text-body text-foreground transition-colors cursor-pointer hover:bg-subtle/40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus data-[popup-open]:border-line-focus disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="size-12 shrink-0 text-secondary transition-transform duration-150 [[data-popup-open]>&]:rotate-180" />
    </BaseSelect.Trigger>
  );
}

export interface UiSdkSelectValueProps {
  placeholder?: string;
  className?: string;
  children?: React.ReactNode | ((value: unknown) => React.ReactNode);
}

export function UiSdkSelectValue({ placeholder, className, children }: UiSdkSelectValueProps) {
  return (
    <BaseSelect.Value
      placeholder={placeholder}
      className={cn(
        "block min-w-0 flex-1 truncate text-left data-[placeholder]:text-placeholder",
        className,
      )}
    >
      {children as React.ComponentProps<typeof BaseSelect.Value>["children"]}
    </BaseSelect.Value>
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
  const portalContainer = useDialogPortalContainer();
  return (
    <BaseSelect.Portal container={portalContainer ?? undefined}>
      <BaseSelect.Positioner
        align={align}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={8}
        alignItemWithTrigger={false}
        className="z-[9999] outline-none"
      >
        <BaseSelect.Popup
          className={cn(
            "w-max min-w-[max(var(--anchor-width,128px),128px)] max-w-[min(calc(100vw-16px),420px)] max-h-[min(var(--available-height,280px),280px)] overflow-y-auto overflow-x-hidden",
            "rounded-lg border border-line bg-popover p-4 text-body text-popover-foreground shadow-lg outline-none",
            "flex flex-col gap-1",
            "transition-[opacity,transform] duration-120 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95",
            className,
          )}
          {...props}
        >
          {children}
        </BaseSelect.Popup>
      </BaseSelect.Positioner>
    </BaseSelect.Portal>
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
    <BaseSelect.Item
      value={value}
      label={resolvedLabel}
      disabled={disabled}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center rounded-md py-6 pl-28 pr-12 text-label outline-none transition-colors",
        "data-[highlighted]:bg-subtle data-[highlighted]:text-primary hover:bg-subtle",
        "data-[selected]:bg-subtle/80 data-[selected]:font-medium data-[selected]:text-primary",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <BaseSelect.ItemIndicator className="absolute left-8 flex size-14 items-center justify-center">
        <Check className="size-13 text-primary stroke-[2.5]" />
      </BaseSelect.ItemIndicator>
      <BaseSelect.ItemText className="min-w-0 flex-1 truncate">{children}</BaseSelect.ItemText>
    </BaseSelect.Item>
  );
}

export function UiSdkSelectGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <BaseSelect.Group className={cn("flex flex-col gap-1", className)} {...props} />;
}

export function UiSdkSelectGroupLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <BaseSelect.GroupLabel
      className={cn(
        "px-8 py-4 text-eyebrow uppercase tracking-[0.06em] text-secondary",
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
  return <BaseSelect.Separator className={cn("my-2 h-px bg-line", className)} {...props} />;
}

export function UiSdkSelectEmpty({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("px-10 py-8 text-center text-caption text-secondary", className)}
      {...props}
    />
  );
}
