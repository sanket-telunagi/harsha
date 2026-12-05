import * as React from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface TooltipContextType {
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  delayDuration: number;
}

const TooltipContext = React.createContext<TooltipContextType | null>(null);

const TooltipProviderContext = React.createContext<{ delayDuration: number }>({
  delayDuration: 100,
});

export function TooltipProvider({
  delayDuration = 120,
  children,
}: {
  delayDuration?: number;
  children: React.ReactNode;
}) {
  return (
    <TooltipProviderContext.Provider value={{ delayDuration }}>
      {children}
    </TooltipProviderContext.Provider>
  );
}

export interface TooltipProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delayDuration?: number;
  className?: string;
  children: React.ReactNode;
}

export function Tooltip({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  delayDuration: customDelay,
  className,
  children,
}: TooltipProps) {
  const provider = React.useContext(TooltipProviderContext);
  const delayDuration = customDelay ?? provider?.delayDuration ?? 100;

  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const triggerRef = React.useRef<HTMLElement | null>(null);

  const setOpen = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setInternalOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange],
  );

  return (
    <TooltipContext.Provider value={{ open, setOpen, triggerRef, delayDuration }}>
      <div className={cn("relative inline-block", className)}>{children}</div>
    </TooltipContext.Provider>
  );
}

export interface TooltipTriggerProps
  extends Omit<React.ButtonHTMLAttributes<HTMLElement>, "render"> {
  asChild?: boolean;
  render?: React.ReactElement | ((props: Record<string, unknown>) => React.ReactElement);
}

export const TooltipTrigger = React.forwardRef<HTMLElement, TooltipTriggerProps>(
  (
    { className, onMouseEnter, onMouseLeave, onFocus, onBlur, asChild, render, children, ...props },
    ref,
  ) => {
    const context = React.useContext(TooltipContext);
    if (!context) throw new Error("TooltipTrigger must be used within Tooltip");

    const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    const handleMouseEnter = (e: React.MouseEvent<HTMLElement>) => {
      timerRef.current = setTimeout(() => {
        context.setOpen(true);
      }, context.delayDuration);
      onMouseEnter?.(e as React.MouseEvent<HTMLButtonElement>);
    };

    const handleMouseLeave = (e: React.MouseEvent<HTMLElement>) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      context.setOpen(false);
      onMouseLeave?.(e as React.MouseEvent<HTMLButtonElement>);
    };

    const handleFocus = (e: React.FocusEvent<HTMLElement>) => {
      context.setOpen(true);
      onFocus?.(e as React.FocusEvent<HTMLButtonElement>);
    };

    const handleBlur = (e: React.FocusEvent<HTMLElement>) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      context.setOpen(false);
      onBlur?.(e as React.FocusEvent<HTMLButtonElement>);
    };

    const assignRef = (node: HTMLElement | null) => {
      context.triggerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as React.MutableRefObject<HTMLElement | null>).current = node;
    };

    const targetElement = render
      ? typeof render === "function"
        ? render({ ...props, ref: assignRef })
        : render
      : asChild && React.isValidElement(children)
        ? children
        : null;

    if (targetElement && React.isValidElement(targetElement)) {
      const targetProps = (targetElement.props ?? {}) as Record<string, unknown>;
      return React.cloneElement(targetElement as React.ReactElement<Record<string, unknown>>, {
        ...props,
        ...targetProps,
        className: cn(className, targetProps.className as string | undefined),
        ref: (node: HTMLElement | null) => {
          assignRef(node);
          const origRef = (targetElement as unknown as { ref?: React.Ref<HTMLElement> }).ref;
          if (typeof origRef === "function") origRef(node);
          else if (origRef && typeof origRef === "object" && "current" in origRef) {
            (origRef as React.MutableRefObject<HTMLElement | null>).current = node;
          }
        },
        onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
          handleMouseEnter(e);
          (targetProps.onMouseEnter as ((e: React.MouseEvent<HTMLElement>) => void) | undefined)?.(
            e,
          );
        },
        onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
          handleMouseLeave(e);
          (targetProps.onMouseLeave as ((e: React.MouseEvent<HTMLElement>) => void) | undefined)?.(
            e,
          );
        },
        onFocus: (e: React.FocusEvent<HTMLElement>) => {
          handleFocus(e);
          (targetProps.onFocus as ((e: React.FocusEvent<HTMLElement>) => void) | undefined)?.(e);
        },
        onBlur: (e: React.FocusEvent<HTMLElement>) => {
          handleBlur(e);
          (targetProps.onBlur as ((e: React.FocusEvent<HTMLElement>) => void) | undefined)?.(e);
        },
      });
    }

    return (
      <button
        ref={assignRef as (node: HTMLButtonElement | null) => void}
        type="button"
        className={cn("inline-flex items-center justify-center", className)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        {...props}
      >
        {children}
      </button>
    );
  },
);
TooltipTrigger.displayName = "TooltipTrigger";

export interface TooltipContentProps extends React.HTMLAttributes<HTMLDivElement> {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
}

export const TooltipContent = React.forwardRef<HTMLDivElement, TooltipContentProps>(
  ({ className, side = "top", sideOffset = 6, style, children, ...props }, ref) => {
    const context = React.useContext(TooltipContext);
    if (!context) throw new Error("TooltipContent must be used within Tooltip");

    const [mounted, setMounted] = React.useState(false);
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const [coords, setCoords] = React.useState<{ left: number; top: number } | null>(null);

    const assignRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        contentRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      },
      [ref],
    );

    React.useEffect(() => {
      setMounted(true);
    }, []);

    const updatePosition = React.useCallback(() => {
      const trigger = context.triggerRef.current;
      const content = contentRef.current;
      if (!trigger || !content || typeof window === "undefined") return;

      const triggerRect = trigger.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const MARGIN = 8;
      const offset = sideOffset;

      // Automatically determine position and avoid viewport edges
      let effectiveSide = side;

      // Check vertical collisions
      if (effectiveSide === "top" && triggerRect.top - contentRect.height - offset < MARGIN) {
        effectiveSide = "bottom";
      } else if (
        effectiveSide === "bottom" &&
        triggerRect.bottom + contentRect.height + offset > window.innerHeight - MARGIN
      ) {
        effectiveSide = "top";
      } else if (
        effectiveSide === "left" &&
        triggerRect.left - contentRect.width - offset < MARGIN
      ) {
        effectiveSide = "right";
      } else if (
        effectiveSide === "right" &&
        triggerRect.right + contentRect.width + offset > window.innerWidth - MARGIN
      ) {
        effectiveSide = "left";
      }

      let top = 0;
      let left = 0;

      if (effectiveSide === "top") {
        top = triggerRect.top - contentRect.height - offset;
        left = triggerRect.left + (triggerRect.width - contentRect.width) / 2;
      } else if (effectiveSide === "bottom") {
        top = triggerRect.bottom + offset;
        left = triggerRect.left + (triggerRect.width - contentRect.width) / 2;
      } else if (effectiveSide === "left") {
        left = triggerRect.left - contentRect.width - offset;
        top = triggerRect.top + (triggerRect.height - contentRect.height) / 2;
      } else if (effectiveSide === "right") {
        left = triggerRect.right + offset;
        top = triggerRect.top + (triggerRect.height - contentRect.height) / 2;
      }

      // Keep within viewport bounds
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - contentRect.width - MARGIN));
      top = Math.max(MARGIN, Math.min(top, window.innerHeight - contentRect.height - MARGIN));

      setCoords((prev) => {
        if (prev && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.top - top) < 0.5) {
          return prev;
        }
        return { left, top };
      });
    }, [side, sideOffset, context.triggerRef]);

    React.useLayoutEffect(() => {
      if (!context.open) {
        setCoords(null);
        return;
      }
      updatePosition();
      window.addEventListener("scroll", updatePosition, true);
      window.addEventListener("resize", updatePosition);
      return () => {
        window.removeEventListener("scroll", updatePosition, true);
        window.removeEventListener("resize", updatePosition);
      };
    }, [context.open, updatePosition]);

    if (!context.open) return null;

    const sideClasses = {
      top: "bottom-full left-1/2 -translate-x-1/2 mb-4",
      bottom: "top-full left-1/2 -translate-x-1/2 mt-4",
      left: "right-full top-1/2 -translate-y-1/2 mr-4",
      right: "left-full top-1/2 -translate-y-1/2 ml-4",
    }[side];

    // During SSR / renderToString, render inline with standard classes so tests pass
    if (!mounted || typeof document === "undefined") {
      return (
        <div
          ref={ref}
          role="tooltip"
          style={{ margin: sideOffset }}
          className={cn(
            "absolute z-50 overflow-hidden rounded-md border border-zinc-700/60 bg-[#18181b] px-10 py-5 text-[11.5px] font-medium text-white shadow-xl transition-opacity duration-150 animate-in fade-in-0 pointer-events-none max-w-[420px] break-all", 
            sideClasses,
            className,
          )}
          {...props}
        >
          {children}
        </div>
      );
    }

    // In browser runtime, render into a Portal on document.body with position: fixed
    // This ensures tooltips are NEVER clipped by parent overflow-hidden or scroll containers!
    return createPortal(
      <div
        ref={assignRef}
        role="tooltip"
        style={{
          position: "fixed",
          left: coords ? coords.left : -9999,
          top: coords ? coords.top : -9999,
          opacity: coords ? 1 : 0,
          visibility: coords ? "visible" : "hidden",
          pointerEvents: "none",
          ...style,
        }}
        className={cn(
          "z-[9999] overflow-hidden rounded-md border border-zinc-700/80 bg-zinc-950 px-10 py-5 text-[11.5px] font-medium text-white shadow-2xl backdrop-blur-md transition-opacity duration-150 ease-out animate-in fade-in-0 max-w-[480px] break-all select-none leading-snug tracking-normal ring-1 ring-white/10 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50",
          className,
        )}
        {...props}
      >
        {children}
      </div>,
      document.body,
    );
  },
);
TooltipContent.displayName = "TooltipContent";

export function TooltipDemo() {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline">Hover</Button>} />
      <TooltipContent>
        <p>Add to library</p>
      </TooltipContent>
    </Tooltip>
  );
}
