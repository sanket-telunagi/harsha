import {
  Menu,
  MenuContent,
  MenuContextTrigger,
  MenuItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@ui-sdk/react/menu";
import { ChevronRight } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface ContextMenuProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delay?: number;
  children?: React.ReactNode;
}

/**
 * Accessible Context Menu powered by @ui-sdk/react/menu.
 * Uses native top-layer popovers, safe-triangle submenu hover intent, and fast transitions.
 */
export function ContextMenu({
  open,
  defaultOpen,
  onOpenChange,
  delay = 0,
  children,
}: ContextMenuProps) {
  return (
    <Menu open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange} delay={delay}>
      {children}
    </Menu>
  );
}

export interface ContextMenuTriggerProps
  extends Omit<React.ComponentPropsWithoutRef<typeof MenuContextTrigger>, "className"> {
  className?: string;
}

export function ContextMenuTrigger({ className, children, ...props }: ContextMenuTriggerProps) {
  return (
    <MenuContextTrigger className={cn("outline-none", className)} {...props}>
      {children}
    </MenuContextTrigger>
  );
}

export interface ContextMenuPopupProps
  extends Omit<React.ComponentPropsWithoutRef<typeof MenuContent>, "className"> {
  className?: string;
}

const POPUP_CLASSES =
  "m-0 z-[99999] min-w-[205px] max-w-[calc(100vw-24px)] max-h-[min(var(--available-height,360px),360px)] overflow-y-auto overflow-x-hidden " +
  "rounded-xl border border-line bg-canvas p-4 text-body text-primary shadow-xl ring-1 ring-line/10 outline-none " +
  "flex flex-col gap-1 origin-[var(--transform-origin)] " +
  "transition-[opacity,transform] duration-100 ease-out " +
  "data-[starting-style]:opacity-0 data-[starting-style]:scale-95 " +
  "data-[ending-style]:opacity-0 data-[ending-style]:scale-95";

export function ContextMenuPopup({
  className,
  sideOffset = 4,
  collisionPadding = 8,
  children,
  ...props
}: ContextMenuPopupProps) {
  return (
    <MenuContent
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(POPUP_CLASSES, className)}
      {...props}
    >
      {children}
    </MenuContent>
  );
}

export const ContextMenuContent = ContextMenuPopup;

export interface ContextMenuItemProps
  extends Omit<React.ComponentPropsWithoutRef<typeof MenuItem>, "className" | "onSelect"> {
  className?: string;
  onSelect?: () => void;
}

export function ContextMenuItem({
  className,
  destructive,
  onSelect,
  onClick,
  children,
  ...props
}: ContextMenuItemProps) {
  return (
    <MenuItem
      destructive={destructive}
      onSelect={onSelect}
      onClick={onClick}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-7 rounded-md px-8 py-5 text-[12.5px] outline-none transition-colors duration-75",
        "text-primary data-[highlighted]:bg-subtle data-[highlighted]:text-primary hover:bg-subtle",
        destructive &&
          "text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      {children}
    </MenuItem>
  );
}

export function ContextMenuLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "px-8 py-4 text-[10.5px] font-semibold uppercase tracking-wider text-secondary select-none",
        className,
      )}
      {...props}
    />
  );
}

export function ContextMenuSeparator({
  className,
  ...props
}: Omit<React.ComponentPropsWithoutRef<typeof MenuSeparator>, "className"> & { className?: string }) {
  return <MenuSeparator className={cn("-mx-4 my-3 h-px bg-line/70", className)} {...props} />;
}

export function ContextMenuShortcut({
  className,
  ...props
}: Omit<React.ComponentPropsWithoutRef<typeof MenuShortcut>, "className"> & { className?: string }) {
  return (
    <MenuShortcut
      className={cn("ml-auto pl-12 font-mono text-[10.5px] tracking-wider text-secondary/75", className)}
      {...props}
    />
  );
}

export interface ContextMenuSubProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delay?: number;
  children?: React.ReactNode;
}

export function ContextMenuSub({
  open,
  defaultOpen,
  onOpenChange,
  delay = 0,
  children,
}: ContextMenuSubProps) {
  return (
    <MenuSub open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange} delay={delay}>
      {children}
    </MenuSub>
  );
}

export interface ContextMenuSubTriggerProps
  extends Omit<React.ComponentPropsWithoutRef<typeof MenuSubTrigger>, "className" | "children"> {
  className?: string;
  children?: React.ReactNode;
}

export function ContextMenuSubTrigger({
  className,
  children,
  ...props
}: ContextMenuSubTriggerProps) {
  return (
    <MenuSubTrigger
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-7 rounded-md px-8 py-5 text-[12.5px] text-primary outline-none transition-colors duration-75",
        "data-[highlighted]:bg-subtle data-[popup-open]:bg-subtle data-[popup-open]:font-medium hover:bg-subtle",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-13 text-secondary transition-transform duration-100 data-[popup-open]:translate-x-1" />
    </MenuSubTrigger>
  );
}

export interface ContextMenuSubPopupProps
  extends Omit<React.ComponentPropsWithoutRef<typeof MenuSubContent>, "className"> {
  className?: string;
}

export function ContextMenuSubPopup({
  className,
  sideOffset = -4,
  alignOffset = -4,
  collisionPadding = 8,
  children,
  ...props
}: ContextMenuSubPopupProps) {
  return (
    <MenuSubContent
      sideOffset={sideOffset}
      alignOffset={alignOffset}
      collisionPadding={collisionPadding}
      className={cn(POPUP_CLASSES, "min-w-[205px]", className)}
      {...props}
    >
      {children}
    </MenuSubContent>
  );
}

export const ContextMenuSubContent = ContextMenuSubPopup;
