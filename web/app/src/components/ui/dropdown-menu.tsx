import { Check, ChevronRight, Circle } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

interface DropdownMenuContextType {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  contentRef: React.RefObject<HTMLDivElement | null>;
}

const DropdownMenuContext = React.createContext<DropdownMenuContextType | null>(null);

function useDropdownMenu() {
  const context = React.useContext(DropdownMenuContext);
  if (!context) {
    throw new Error("DropdownMenu components must be used within a <DropdownMenu>");
  }
  return context;
}

export interface DropdownMenuProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children?: React.ReactNode;
}

export function DropdownMenu({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  className,
  children,
}: DropdownMenuProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isOpenControlled = controlledOpen !== undefined;
  const open = isOpenControlled ? controlledOpen : uncontrolledOpen;

  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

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
        setOpen(false);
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
    <DropdownMenuContext.Provider value={{ open, setOpen, triggerRef, contentRef }}>
      <div className={cn("relative inline-block text-left", className)}>{children}</div>
    </DropdownMenuContext.Provider>
  );
}

export interface DropdownMenuTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  render?: React.ReactElement;
}

export const DropdownMenuTrigger = React.forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(
  ({ className, children, render, asChild, onClick, ...props }, forwardedRef) => {
    const { open, setOpen, triggerRef } = useDropdownMenu();

    React.useImperativeHandle(forwardedRef, () => triggerRef.current as HTMLButtonElement);

    const targetElement = render ?? (asChild && React.isValidElement(children) ? children : null);

    if (targetElement && React.isValidElement(targetElement)) {
      const child = targetElement as React.ReactElement<any>;
      return React.cloneElement(child, {
        ref: triggerRef,
        "aria-expanded": open,
        "aria-haspopup": "menu",
        onClick: (e: React.MouseEvent) => {
          child.props.onClick?.(e);
          setOpen((prev) => !prev);
        },
        className: cn(child.props.className, className),
      });
    }

    return (
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => {
          setOpen((prev) => !prev);
          onClick?.(e);
        }}
        className={cn("outline-none", className)}
        {...props}
      >
        {children}
      </button>
    );
  },
);
DropdownMenuTrigger.displayName = "DropdownMenuTrigger";

export interface DropdownMenuContentProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "end" | "center";
  side?: "top" | "bottom";
}

export const DropdownMenuContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  ({ className, children, align = "start", side = "bottom", ...props }, forwardedRef) => {
    const { open, contentRef } = useDropdownMenu();

    React.useImperativeHandle(forwardedRef, () => contentRef.current as HTMLDivElement);

    if (!open) return null;

    return (
      <div
        ref={contentRef}
        role="menu"
        className={cn(
          "absolute z-50 min-w-[8rem] max-w-[calc(100vw-24px)] w-max rounded-control border border-line bg-canvas p-4 text-body text-primary shadow-lg ring-1 ring-line/10 overflow-visible",
          side === "top" ? "bottom-full mb-4" : "top-full mt-4",
          align === "end" ? "right-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "left-0",
          className,
        )}
        {...props}
      >
        <div className="flex flex-col gap-1">{children}</div>
      </div>
    );
  },
);
DropdownMenuContent.displayName = "DropdownMenuContent";

export interface DropdownMenuItemProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean;
  disabled?: boolean;
}

export const DropdownMenuItem = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(
  ({ className, inset, disabled, onClick, ...props }, ref) => {
    const { setOpen } = useDropdownMenu();

    return (
      <div
        ref={ref}
        role="menuitem"
        data-disabled={disabled ? "" : undefined}
        onClick={(e) => {
          if (disabled) return;
          onClick?.(e);
          setOpen(false);
        }}
        className={cn(
          "relative flex cursor-pointer select-none items-center rounded-control px-8 py-6 text-label outline-none transition-colors",
          "hover:bg-subtle hover:text-primary focus:bg-subtle focus:text-primary",
          inset && "pl-28",
          disabled && "pointer-events-none opacity-50",
          className,
        )}
        {...props}
      />
    );
  },
);
DropdownMenuItem.displayName = "DropdownMenuItem";

interface DropdownMenuRadioContextType {
  value?: string;
  onValueChange?: (val: string) => void;
}

const DropdownMenuRadioContext = React.createContext<DropdownMenuRadioContextType>({});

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
    <DropdownMenuRadioContext.Provider value={{ value, onValueChange }}>
      <div role="radiogroup" className={cn("flex flex-col gap-1", className)} {...props}>
        {children}
      </div>
    </DropdownMenuRadioContext.Provider>
  );
}

export interface DropdownMenuRadioItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  closeOnClick?: boolean;
  disabled?: boolean;
}

export const DropdownMenuRadioItem = React.forwardRef<HTMLDivElement, DropdownMenuRadioItemProps>(
  ({ className, children, value, closeOnClick = true, disabled, onClick, ...props }, ref) => {
    const { setOpen } = useDropdownMenu();
    const radioContext = React.useContext(DropdownMenuRadioContext);
    const isChecked = radioContext.value === value;

    return (
      <div
        ref={ref}
        role="menuitemradio"
        aria-checked={isChecked}
        data-state={isChecked ? "checked" : "unchecked"}
        data-disabled={disabled ? "" : undefined}
        onClick={(e) => {
          if (disabled) return;
          radioContext.onValueChange?.(value);
          onClick?.(e);
          if (closeOnClick) {
            setOpen(false);
          }
        }}
        className={cn(
          "relative flex cursor-pointer select-none items-center justify-between gap-8 rounded-control px-8 py-6 text-label outline-none transition-colors",
          "hover:bg-subtle hover:text-primary focus:bg-subtle focus:text-primary",
          isChecked && "bg-subtle/80 font-medium text-primary",
          disabled && "pointer-events-none opacity-50",
          className,
        )}
        {...props}
      >
        <span className="flex min-w-0 flex-1 items-center gap-8 [&_svg]:size-15 [&_svg]:shrink-0">
          {children}
        </span>
        <span className="flex size-16 shrink-0 items-center justify-center">
          {isChecked && <Check className="size-14 text-primary" />}
        </span>
      </div>
    );
  },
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
        "px-8 py-4 text-eyebrow font-semibold uppercase text-secondary tracking-wider",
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
  return <div className={cn("-mx-4 my-4 h-[1px] bg-line", className)} {...props} />;
}

export function DropdownMenuGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1", className)} {...props} />;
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
      className={cn("ml-auto text-[10px] tracking-widest text-placeholder font-mono", className)}
      {...props}
    />
  );
}

interface DropdownMenuSubContextType {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const DropdownMenuSubContext = React.createContext<DropdownMenuSubContextType | null>(null);

export function DropdownMenuSub({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleMouseEnter = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setOpen(true);
  };

  const handleMouseLeave = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      setOpen(false);
    }, 180);
  };

  React.useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  return (
    <DropdownMenuSubContext.Provider value={{ open, setOpen }}>
      <div className="relative" onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
        {children}
      </div>
    </DropdownMenuSubContext.Provider>
  );
}

export const DropdownMenuSubTrigger = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { inset?: boolean }
>(({ className, inset, children, onClick, ...props }, ref) => {
  const context = React.useContext(DropdownMenuSubContext);
  return (
    <div
      ref={ref}
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={context?.open}
      onClick={(e) => {
        e.stopPropagation();
        context?.setOpen((prev) => !prev);
        onClick?.(e);
      }}
      className={cn(
        "relative flex cursor-pointer select-none items-center rounded-control px-8 py-6 text-label outline-none transition-colors",
        "hover:bg-subtle hover:text-primary focus:bg-subtle focus:text-primary",
        context?.open && "bg-subtle text-primary font-medium",
        inset && "pl-28",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight
        className={cn(
          "ml-auto size-12 text-placeholder transition-transform",
          context?.open && "rotate-90 text-primary",
        )}
      />
    </div>
  );
});
DropdownMenuSubTrigger.displayName = "DropdownMenuSubTrigger";

export const DropdownMenuSubContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { side?: "left" | "right" | "bottom"; align?: "top" | "bottom" }
>(({ className, children, side = "right", align = "top", ...props }, ref) => {
  const context = React.useContext(DropdownMenuSubContext);
  if (!context?.open) return null;

  return (
    <div
      ref={ref}
      role="menu"
      className={cn(
        "absolute z-[60] min-w-[10rem] overflow-hidden rounded-control border border-line bg-canvas p-4 text-body text-primary shadow-xl ring-1 ring-line/10 animate-in fade-in-0 zoom-in-95",
        side === "bottom"
          ? "right-0 top-full mt-2"
          : cn(
              align === "bottom" ? "bottom-0" : "top-0",
              side === "left" ? "right-full mr-2" : "left-full ml-2",
            ),
        className,
      )}
      {...props}
    >
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
});
DropdownMenuSubContent.displayName = "DropdownMenuSubContent";
