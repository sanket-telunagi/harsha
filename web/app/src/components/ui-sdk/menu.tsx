import { Menu } from "@base-ui/react/menu";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkMenuProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

export function UiSdkMenu({ open, defaultOpen, onOpenChange, children }: UiSdkMenuProps) {
  return (
    <Menu.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      {children}
    </Menu.Root>
  );
}

export function UiSdkMenuTrigger({
  className,
  children,
  ...props
}: Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "value" | "defaultValue" | "onChange" | "onSelect"
>) {
  return (
    <Menu.Trigger
      className={cn(
        "outline-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        className,
      )}
      {...props}
    >
      {children}
    </Menu.Trigger>
  );
}

export interface UiSdkMenuContentProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  children?: React.ReactNode;
}

export function UiSdkMenuContent({
  className,
  align = "start",
  side = "bottom",
  sideOffset = 6,
  children,
  ...props
}: UiSdkMenuContentProps) {
  return (
    <Menu.Portal>
      <Menu.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className="z-[9999] outline-none"
      >
        <Menu.Popup
          className={cn(
            "min-w-[160px] w-max max-w-[calc(100vw-24px)] max-h-[min(var(--available-height,320px),320px)] overflow-y-auto overflow-x-hidden",
            "rounded-lg border border-line bg-popover p-4 text-body text-popover-foreground shadow-lg outline-none",
            "flex flex-col gap-1",
            "transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] origin-[var(--transform-origin)] will-change-[transform,opacity] data-[starting-style]:opacity-0 data-[starting-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:duration-100 data-[ending-style]:ease-in motion-reduce:transition-none",
            className,
          )}
          {...props}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export interface UiSdkMenuItemProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "value" | "onSelect"> {
  disabled?: boolean;
  destructive?: boolean;
  closeOnSelect?: boolean;
  onSelect?: () => void;
}

export function UiSdkMenuItem({
  disabled,
  destructive,
  closeOnSelect = true,
  onSelect,
  onClick,
  className,
  children,
  ...props
}: UiSdkMenuItemProps) {
  return (
    <Menu.Item
      disabled={disabled}
      closeOnClick={closeOnSelect}
      onClick={(e) => {
        onClick?.(e);
        onSelect?.();
      }}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-8 rounded-md px-8 py-6 text-label text-primary outline-none transition-colors",
        "focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        destructive &&
          "text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
    </Menu.Item>
  );
}

export function UiSdkMenuLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "px-8 py-4 text-eyebrow uppercase tracking-[0.06em] text-secondary",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkMenuGroup({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <Menu.Group className={cn("flex flex-col gap-1", className)} {...props} />;
}

export function UiSdkMenuSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <Menu.Separator className={cn("my-2 h-px bg-line", className)} {...props} />;
}
