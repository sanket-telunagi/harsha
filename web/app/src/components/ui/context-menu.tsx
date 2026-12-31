import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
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

export function ContextMenu({ open, defaultOpen, onOpenChange, children }: ContextMenuProps) {
  return (
    <BaseContextMenu.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      {children}
    </BaseContextMenu.Root>
  );
}

export interface ContextMenuTriggerProps extends React.HTMLAttributes<HTMLDivElement> {
  render?: React.ReactElement;
}

export function ContextMenuTrigger({
  className,
  children,
  render,
  ...props
}: ContextMenuTriggerProps) {
  if (render) {
    return (
      <BaseContextMenu.Trigger
        render={render}
        className={cn("outline-none", className)}
        {...props}
      />
    );
  }
  return (
    <BaseContextMenu.Trigger className={cn("outline-none", className)} {...props}>
      {children}
    </BaseContextMenu.Trigger>
  );
}

export interface ContextMenuPopupProps extends React.HTMLAttributes<HTMLDivElement> {
  sideOffset?: number;
  alignOffset?: number;
  collisionPadding?: number;
}

const POPUP_CLASSES =
  "min-w-[196px] max-w-[calc(100vw-16px)] max-h-[min(var(--available-height,360px),360px)] overflow-y-auto overflow-x-hidden " +
  "rounded-lg border border-line bg-popover p-4 text-body text-popover-foreground shadow-lg outline-none " +
  "flex flex-col gap-1 " +
  "transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] origin-[var(--transform-origin)] will-change-[transform,opacity] motion-reduce:transition-none " +
  "data-[starting-style]:opacity-0 data-[starting-style]:scale-95 " +
  "data-[ending-style]:opacity-0 data-[ending-style]:scale-95";

export function ContextMenuPopup({
  className,
  sideOffset = 4,
  alignOffset = 0,
  collisionPadding = 8,
  children,
  ...props
}: ContextMenuPopupProps) {
  return (
    <BaseContextMenu.Portal>
      <BaseContextMenu.Positioner
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className="z-[9999] outline-none"
      >
        <BaseContextMenu.Popup className={cn(POPUP_CLASSES, className)} {...props}>
          {children}
        </BaseContextMenu.Popup>
      </BaseContextMenu.Positioner>
    </BaseContextMenu.Portal>
  );
}

export const ContextMenuContent = ContextMenuPopup;

export interface ContextMenuItemProps extends React.HTMLAttributes<HTMLDivElement> {
  destructive?: boolean;
  disabled?: boolean;
  closeOnClick?: boolean;
  onSelect?: () => void;
}

export function ContextMenuItem({
  className,
  destructive,
  disabled,
  closeOnClick = true,
  onSelect,
  onClick,
  children,
  ...props
}: ContextMenuItemProps) {
  return (
    <BaseContextMenu.Item
      disabled={disabled}
      closeOnClick={closeOnClick}
      onClick={(e) => {
        onClick?.(e);
        onSelect?.();
      }}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-8 rounded-md px-8 py-5 text-label outline-none transition-colors duration-75",
        "text-primary focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        destructive &&
          "text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      {children}
    </BaseContextMenu.Item>
  );
}

export function ContextMenuLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "px-8 py-4 text-eyebrow uppercase tracking-[0.06em] text-secondary select-none",
        className,
      )}
      {...props}
    />
  );
}

export function ContextMenuSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <BaseContextMenu.Separator
      className={cn("-mx-4 my-3 h-px bg-line", className)}
      {...props}
    />
  );
}

export function ContextMenuShortcut({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "ml-auto pl-12 font-mono text-[11px] tracking-wider text-placeholder",
        className,
      )}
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
  children,
}: ContextMenuSubProps) {
  return (
    <BaseContextMenu.SubmenuRoot
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      {children}
    </BaseContextMenu.SubmenuRoot>
  );
}

export interface ContextMenuSubTriggerProps extends React.HTMLAttributes<HTMLDivElement> {
  disabled?: boolean;
}

export function ContextMenuSubTrigger({
  className,
  children,
  disabled,
  ...props
}: ContextMenuSubTriggerProps) {
  return (
    <BaseContextMenu.SubmenuTrigger
      disabled={disabled}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-8 rounded-md px-8 py-5 text-label text-primary outline-none transition-colors duration-75",
        "focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[popup-open]:bg-accent/70 data-[popup-open]:font-medium",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-13 text-secondary" />
    </BaseContextMenu.SubmenuTrigger>
  );
}

export interface ContextMenuSubPopupProps extends React.HTMLAttributes<HTMLDivElement> {
  sideOffset?: number;
  alignOffset?: number;
  collisionPadding?: number;
}

export function ContextMenuSubPopup({
  className,
  sideOffset = 2,
  alignOffset = -4,
  collisionPadding = 8,
  children,
  ...props
}: ContextMenuSubPopupProps) {
  return (
    <BaseContextMenu.Portal>
      <BaseContextMenu.Positioner
        side="right"
        align="start"
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className="z-[9999] outline-none"
      >
        <BaseContextMenu.Popup className={cn(POPUP_CLASSES, className)} {...props}>
          {children}
        </BaseContextMenu.Popup>
      </BaseContextMenu.Positioner>
    </BaseContextMenu.Portal>
  );
}

export const ContextMenuSubContent = ContextMenuSubPopup;
