import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

interface Anchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface HoverCardContextValue {
  open: boolean;
  anchor: Anchor | null;
  /** Opens after `openDelay` anchored to `rect`; re-anchors immediately when already open. */
  show: (rect: Anchor) => void;
  /** Closes after `closeDelay` unless the pointer re-enters the trigger or the card. */
  hide: () => void;
  keepOpen: () => void;
  close: () => void;
}

const HoverCardContext = React.createContext<HoverCardContextValue | null>(null);

export function useHoverCard(): HoverCardContextValue {
  const ctx = React.useContext(HoverCardContext);
  if (!ctx) throw new Error("HoverCard components must be used within <HoverCard>");
  return ctx;
}

export interface HoverCardProps {
  openDelay?: number;
  closeDelay?: number;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

export function HoverCard({
  openDelay = 250,
  closeDelay = 150,
  onOpenChange,
  children,
}: HoverCardProps) {
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<Anchor | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRef = React.useRef(open);
  openRef.current = open;
  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const set = React.useCallback((next: boolean) => {
    setOpen(next);
    onOpenChangeRef.current?.(next);
  }, []);

  const value = React.useMemo<HoverCardContextValue>(
    () => ({
      open,
      anchor,
      show: (rect) => {
        clear();
        setAnchor(rect);
        if (openRef.current) return;
        timer.current = setTimeout(() => set(true), openDelay);
      },
      hide: () => {
        clear();
        timer.current = setTimeout(() => set(false), closeDelay);
      },
      keepOpen: clear,
      close: () => {
        clear();
        set(false);
      },
    }),
    [open, anchor, openDelay, closeDelay, set],
  );

  React.useEffect(() => clear, []);

  return <HoverCardContext.Provider value={value}>{children}</HoverCardContext.Provider>;
}

export function HoverCardTrigger({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  const { show, hide, close } = useHoverCard();
  return (
    <span
      className={className}
      onPointerEnter={(e) => show(e.currentTarget.getBoundingClientRect())}
      onPointerLeave={hide}
      onFocus={(e) => show(e.currentTarget.getBoundingClientRect())}
      onBlur={hide}
      onKeyDown={(e) => e.key === "Escape" && close()}
      {...props}
    >
      {children}
    </span>
  );
}

const GAP = 6;
const MARGIN = 8;

export function HoverCardContent({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const { open, anchor, keepOpen, hide, close } = useHoverCard();
  const ref = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<{ left: number; top: number } | null>(null);

  React.useLayoutEffect(() => {
    if (!open || !anchor || !ref.current) {
      setPosition(null);
      return;
    }
    const { width, height } = ref.current.getBoundingClientRect();
    const below = anchor.bottom + GAP;
    const top =
      below + height + MARGIN > window.innerHeight && anchor.top - GAP - height > MARGIN
        ? anchor.top - GAP - height
        : below;
    const left = Math.min(
      Math.max(MARGIN, anchor.left),
      Math.max(MARGIN, window.innerWidth - width - MARGIN),
    );
    setPosition({ left, top });
  }, [open, anchor]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close]);

  if (!open || !anchor) return null;
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      onPointerEnter={keepOpen}
      onPointerLeave={hide}
      style={{
        position: "fixed",
        left: position?.left ?? anchor.left,
        top: position?.top ?? anchor.bottom + GAP,
        visibility: position ? "visible" : "hidden",
      }}
      className={cn(
        "z-[60] w-max max-w-360 rounded-control border border-line bg-canvas p-12 text-body text-primary shadow-lg outline-none animate-in fade-in-0 zoom-in-95",
        className,
      )}
      {...props}
    >
      {children}
    </div>,
    document.body,
  );
}
