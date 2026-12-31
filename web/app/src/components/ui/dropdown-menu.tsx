import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";
import { useDialogPortalContainer } from "./dialog";

const DropdownMenuMetaContext = React.createContext<{
  fallbackContainer: HTMLElement | null;
  setTriggerEl: (el: HTMLElement | null) => void;
}>({
  fallbackContainer: null,
  setTriggerEl: () => {},
});

export interface DropdownMenuProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children?: React.ReactNode;
}

export function DropdownMenu({
  open,
  defaultOpen,
  onOpenChange,
  children,
}: DropdownMenuProps) {
  const [fallbackContainer, setFallbackContainer] = React.useState<HTMLElement | null>(null);
  const setTriggerEl = React.useCallback((el: HTMLElement | null) => {
    const dialog = el?.closest<HTMLElement>("[role='dialog']") ?? null;
    setFallbackContainer((prev) => (prev === dialog ? prev : dialog));
  }, []);

  return (
    <DropdownMenuMetaContext.Provider value={{ fallbackContainer, setTriggerEl }}>
      <Menu.Root
        modal={false}
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
      >
        {children}
      </Menu.Root>
    </DropdownMenuMetaContext.Provider>
  );
}

export interface DropdownMenuTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  render?: React.ReactElement;
}

export const DropdownMenuTrigger = React.forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(
  ({ className, children, render, asChild, ...props }, ref) => {
    const { setTriggerEl } = React.useContext(DropdownMenuMetaContext);
    const mergedRef = React.useCallback(
      (node: HTMLButtonElement | null) => {
        setTriggerEl(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref, setTriggerEl],
    );
    const targetRender = render ?? (asChild && React.isValidElement(children) ? children : undefined);
    if (targetRender) {
      return (
        <Menu.Trigger
          ref={mergedRef}
          render={targetRender}
          className={cn("inline-flex items-center justify-center", className)}
          {...props}
        />
      );
    }
    return (
      <Menu.Trigger
        ref={mergedRef}
        className={cn(
          "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
          className,
        )}
        {...props}
      >
        {children}
      </Menu.Trigger>
    );
  },
);
DropdownMenuTrigger.displayName = "DropdownMenuTrigger";

export interface DropdownMenuContentProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "end" | "center";
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
}

export const DropdownMenuContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  ({ className, children, align = "start", side = "bottom", sideOffset = 4, ...props }, ref) => {
    const contextPortalContainer = useDialogPortalContainer();
    const { fallbackContainer } = React.useContext(DropdownMenuMetaContext);
    const portalContainer = contextPortalContainer ?? fallbackContainer;

    return (
      <Menu.Portal container={portalContainer ?? undefined}>
        <Menu.Positioner
          positionMethod="fixed"
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={8}
          className="isolate z-[99999] outline-none"
        >
          <Menu.Popup
            ref={ref}
            className={cn(
              "pointer-events-auto min-w-[144px] max-w-[calc(100vw-16px)] max-h-[min(var(--available-height,320px),320px)] overflow-y-auto overflow-x-hidden",
              "rounded-lg border border-border bg-popover p-4 text-body text-popover-foreground shadow-lg ring-1 ring-foreground/5 dark:shadow-[0_14px_32px_-4px_rgba(0,0,0,0.55)] dark:ring-white/10 outline-none",
              "flex flex-col gap-1 origin-[var(--transform-origin)] will-change-[transform,opacity]",
              "transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]",
              "data-[starting-style]:opacity-0 data-[starting-style]:scale-[0.97]",
              "data-[side=bottom]:data-[starting-style]:-translate-y-4 data-[side=top]:data-[starting-style]:translate-y-4",
              "data-[ending-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:duration-100 data-[ending-style]:ease-in",
              "motion-reduce:transition-none",
              className,
            )}
            {...props}
          >
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    );
  },
);
DropdownMenuContent.displayName = "DropdownMenuContent";

export interface DropdownMenuItemProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean;
  disabled?: boolean;
  closeOnClick?: boolean;
}

export const DropdownMenuItem = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(
  ({ className, inset, disabled, closeOnClick = true, onClick, ...props }, ref) => (
    <Menu.Item
      ref={ref}
      disabled={disabled}
      closeOnClick={closeOnClick}
      onClick={onClick}
      className={cn(
        "relative flex cursor-pointer select-none items-center rounded-md px-8 py-6 text-label text-primary outline-none transition-colors duration-100",
        "focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        inset && "pl-28",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
DropdownMenuItem.displayName = "DropdownMenuItem";

export interface DropdownMenuRadioGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string;
  onValueChange?: (value: string) => void;
}

export function DropdownMenuRadioGroup({
  value,
  onValueChange,
  className,
  children,
  ...props
}: DropdownMenuRadioGroupProps) {
  return (
    <Menu.RadioGroup
      value={value}
      onValueChange={(nextValue) => onValueChange?.(String(nextValue))}
      className={cn("flex flex-col gap-1", className)}
      {...props}
    >
      {children}
    </Menu.RadioGroup>
  );
}

export interface DropdownMenuRadioItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  closeOnClick?: boolean;
  disabled?: boolean;
}

export const DropdownMenuRadioItem = React.forwardRef<HTMLDivElement, DropdownMenuRadioItemProps>(
  ({ className, children, value, closeOnClick = true, disabled, onClick, ...props }, ref) => (
    <Menu.RadioItem
      ref={ref}
      value={value}
      closeOnClick={closeOnClick}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative flex cursor-pointer select-none items-center justify-between gap-8 rounded-md px-8 py-6 text-label text-primary outline-none transition-colors",
        "focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        "data-[checked]:font-medium data-[checked]:text-foreground",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="flex min-w-0 flex-1 items-center gap-8 [&_svg]:size-14 [&_svg]:shrink-0">
        {children}
      </span>
      <Menu.RadioItemIndicator className="flex size-16 shrink-0 items-center justify-center">
        <Check className="size-14 text-primary" />
      </Menu.RadioItemIndicator>
    </Menu.RadioItem>
  ),
);
DropdownMenuRadioItem.displayName = "DropdownMenuRadioItem";

export function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { inset?: boolean }) {
  return (
    <div
      className={cn(
        "px-8 py-4 text-eyebrow uppercase text-secondary tracking-[0.05em]",
        inset && "pl-28",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <Menu.Separator className={cn("-mx-4 my-4 h-px bg-line", className)} {...props} />;
}

export function DropdownMenuGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <Menu.Group className={cn("flex flex-col gap-1", className)} {...props} />;
}

export function DropdownMenuPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

export function DropdownMenuShortcut({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn("ml-auto pl-12 text-[11px] tracking-wider text-placeholder font-mono", className)}
      {...props}
    />
  );
}

export function DropdownMenuSub({ children }: { children: React.ReactNode }) {
  return <Menu.SubmenuRoot>{children}</Menu.SubmenuRoot>;
}

export const DropdownMenuSubTrigger = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { inset?: boolean }
>(({ className, inset, children, ...props }, ref) => (
  <Menu.SubmenuTrigger
    ref={ref}
    className={cn(
      "relative flex cursor-pointer select-none items-center rounded-md px-8 py-6 text-label text-primary outline-none transition-colors",
      "focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[popup-open]:bg-accent/70 data-[popup-open]:font-medium",
      inset && "pl-28",
      className,
    )}
    {...props}
  >
    {children}
    <ChevronRight className="ml-auto size-12 text-secondary" />
  </Menu.SubmenuTrigger>
));
DropdownMenuSubTrigger.displayName = "DropdownMenuSubTrigger";

export const DropdownMenuSubContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    side?: "left" | "right" | "bottom" | "top";
    align?: "start" | "center" | "end" | "top" | "bottom";
  }
>(({ className, children, side = "right", align = "start", ...props }, ref) => {
  const resolvedAlign = align === "top" ? "start" : align === "bottom" ? "end" : align;
  return (
    <Menu.Portal>
      <Menu.Positioner
        side={side}
        align={resolvedAlign}
        sideOffset={4}
        collisionPadding={8}
        className="z-[9999] outline-none"
      >
        <Menu.Popup
          ref={ref}
          className={cn(
            "min-w-[160px] overflow-hidden rounded-lg border border-line bg-popover p-4 text-body text-popover-foreground shadow-lg outline-none",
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
});
DropdownMenuSubContent.displayName = "DropdownMenuSubContent";
