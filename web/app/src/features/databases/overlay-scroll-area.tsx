import {
  type HTMLAttributes,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
} from "react";
import "./workbook-scroll.css";

const MIN_THUMB = 24;
const HIDE_DELAY_MS = 900;

type Axis = "x" | "y";

/**
 * Scroll container whose scrollbars float over the content instead of taking layout space,
 * so sticky headers and row borders stay continuous. Thumbs show on hover and while scrolling.
 */
export function OverlayScrollArea({
  children,
  className = "",
  viewportClassName = "",
  viewportProps,
  viewportRef,
  nativeScrollbars = false,
}: {
  children: ReactNode;
  className?: string;
  viewportClassName?: string;
  viewportProps?: HTMLAttributes<HTMLDivElement>;
  viewportRef?: RefObject<HTMLDivElement | null>;
  /** Show thin native scrollbars (helps horizontal scrolling in wide result tables). */
  nativeScrollbars?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const vThumbRef = useRef<HTMLDivElement>(null);
  const hThumbRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const dragRef = useRef<{ axis: Axis; start: number; startScroll: number; ratio: number } | null>(
    null,
  );

  const setViewport = useCallback(
    (node: HTMLDivElement | null) => {
      viewRef.current = node;
      if (viewportRef) viewportRef.current = node;
    },
    [viewportRef],
  );

  const update = useCallback(() => {
    const el = viewRef.current;
    const vThumb = vThumbRef.current;
    const hThumb = hThumbRef.current;
    if (!el || !vThumb || !hThumb) return;
    const { clientHeight, scrollHeight, scrollTop, clientWidth, scrollWidth, scrollLeft } = el;

    if (scrollHeight > clientHeight + 1) {
      const size = Math.max(MIN_THUMB, (clientHeight * clientHeight) / scrollHeight);
      const offset = (scrollTop / (scrollHeight - clientHeight)) * (clientHeight - size);
      vThumb.style.display = "block";
      vThumb.style.height = `${size}px`;
      vThumb.style.transform = `translateY(${offset}px)`;
    } else {
      vThumb.style.display = "none";
    }

    if (scrollWidth > clientWidth + 1) {
      const size = Math.max(MIN_THUMB, (clientWidth * clientWidth) / scrollWidth);
      const offset = (scrollLeft / (scrollWidth - clientWidth)) * (clientWidth - size);
      hThumb.style.display = "block";
      hThumb.style.width = `${size}px`;
      hThumb.style.transform = `translateX(${offset}px)`;
    } else {
      hThumb.style.display = "none";
    }
    rootRef.current?.toggleAttribute("data-has-x-scroll", scrollWidth > clientWidth + 1);
  }, []);

  const flash = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    root.setAttribute("data-scrolling", "");
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!dragRef.current) root.removeAttribute("data-scrolling");
    }, HIDE_DELAY_MS);
  }, []);

  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const resizeObserver = new ResizeObserver(update);
    const observeChildren = () => {
      resizeObserver.observe(el);
      for (const child of Array.from(el.children)) resizeObserver.observe(child);
      update();
    };
    observeChildren();
    const mutationObserver = new MutationObserver(observeChildren);
    mutationObserver.observe(el, { childList: true });
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.clearTimeout(hideTimer.current);
    };
  }, [update]);

  const startDrag = (axis: Axis, event: ReactPointerEvent<HTMLDivElement>) => {
    const el = viewRef.current;
    if (!el) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const vertical = axis === "y";
    const client = vertical ? el.clientHeight : el.clientWidth;
    const scroll = vertical ? el.scrollHeight : el.scrollWidth;
    const size = Math.max(MIN_THUMB, (client * client) / scroll);
    dragRef.current = {
      axis,
      start: vertical ? event.clientY : event.clientX,
      startScroll: vertical ? el.scrollTop : el.scrollLeft,
      ratio: (scroll - client) / Math.max(1, client - size),
    };
    rootRef.current?.setAttribute("data-scrolling", "");
  };

  const onDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = viewRef.current;
    if (!drag || !el) return;
    const delta = (drag.axis === "y" ? event.clientY : event.clientX) - drag.start;
    if (drag.axis === "y") el.scrollTop = drag.startScroll + delta * drag.ratio;
    else el.scrollLeft = drag.startScroll + delta * drag.ratio;
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    flash();
  };

  const thumbClass =
    "absolute z-40 hidden rounded-full bg-primary/25 opacity-0 transition-opacity duration-200 hover:bg-primary/45 group-hover/scroll:opacity-100 group-data-[scrolling]/scroll:opacity-100";

  return (
    <div ref={rootRef} className={`group/scroll relative min-h-0 overflow-hidden ${className}`}>
      <div
        {...viewportProps}
        ref={setViewport}
        className={`h-full w-full overflow-auto ${nativeScrollbars ? "scrollbar-minimal" : "scrollbar-none"} ${viewportClassName}`}
        onWheel={(event) => {
          const el = viewRef.current;
          if (
            el &&
            event.shiftKey &&
            Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
            el.scrollWidth > el.clientWidth + 1
          ) {
            el.scrollLeft += event.deltaY;
            event.preventDefault();
          }
          viewportProps?.onWheel?.(event);
        }}
        onScroll={(event) => {
          update();
          flash();
          viewportProps?.onScroll?.(event);
        }}
      >
        {children}
      </div>
      <div
        ref={vThumbRef}
        aria-hidden
        className={`${thumbClass} right-[2px] top-0 w-[6px]`}
        onPointerDown={(event) => startDrag("y", event)}
        onPointerMove={onDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <div
        ref={hThumbRef}
        aria-hidden
        className={`${thumbClass} bottom-[2px] left-0 h-[6px] group-data-[has-x-scroll]/scroll:opacity-60`}
        onPointerDown={(event) => startDrag("x", event)}
        onPointerMove={onDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
    </div>
  );
}
