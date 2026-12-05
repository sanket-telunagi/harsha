import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkMenuProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

/**
 * Accessible dropdown Menu powered by Vercel Labs UI SDK (@ui-sdk/react/menu).
 * Uses native top-layer popovers so menus inside overflow-hidden resizable panels
 * never clip or expand across the viewport.
 */
export function UiSdkMenu({ open, defaultOpen, onOpenChange, children }: UiSdkMenuProps) {
  return (
    <Menu open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {children}
    </Menu>
  );
}

export function UiSdkMenuTrigger({
  className,
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "defaultValue" | "onChange" | "onSelect">) {
  return (
    <MenuTrigger className={cn("outline-none cursor-pointer", className)} {...props}>
      {children}
    </MenuTrigger>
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
    <MenuContent
      align={align}
      side={side}
      sideOffset={sideOffset}
      collisionPadding={8}
      className={cn(
        "m-0 z-[99999] min-w-[10rem] w-max max-w-[calc(100vw-24px)] max-h-[min(var(--available-height,320px),320px)] overflow-y-auto overflow-x-hidden",
        "rounded-control border border-line bg-canvas p-4 text-body text-primary shadow-lg ring-1 ring-line/10 outline-none",
        "flex flex-col gap-1",
        className,
      )}
      {...props}
    >
      {children}
    </MenuContent>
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
    <MenuItem
      disabled={disabled}
      destructive={destructive}
      closeOnSelect={closeOnSelect}
      onSelect={onSelect}
      onClick={onClick}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-8 rounded-control px-8 py-6 text-label outline-none transition-colors",
        "data-[highlighted]:bg-subtle data-[highlighted]:text-primary hover:bg-subtle hover:text-primary",
        destructive && "text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
    </MenuItem>
  );
}

export function UiSdkMenuLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <MenuGroupLabel
      className={cn(
        "px-8 py-4 text-[10px] font-semibold uppercase tracking-wider text-secondary",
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
  return <MenuGroup className={cn("flex flex-col gap-1", className)} {...props} />;
}

export function UiSdkMenuSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <MenuSeparator className={cn("my-2 h-px bg-line", className)} {...props} />;
}
