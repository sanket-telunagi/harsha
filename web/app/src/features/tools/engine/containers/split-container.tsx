import type React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { ContainerInstanceNode, LayoutNode } from "../../ast";
import { WidgetOutlet } from "../widget-outlet";

export type SplitDirection = "horizontal" | "vertical";

export interface SplitContainerProps {
  node: ContainerInstanceNode;
  depth?: number;
  maxDepth?: number;
  className?: string;
  renderChild?: (child: LayoutNode) => React.ReactNode;
  onResize?: (ratio: [number, number]) => void;
}

/**
 * SplitContainer: Resizable split-pane container powered by native pointer drag events.
 * Renders left/right (or top/bottom) panes with exact flex-basis percentage proportions,
 * resizer splitter bar with min/max panel constraints, and fallback empty panes.
 * Recursively mounts children via <WidgetOutlet />.
 */
export function SplitContainer({
  node,
  depth = 0,
  maxDepth = 100,
  className,
  renderChild,
  onResize,
}: SplitContainerProps) {
  const direction = (node.props?.direction as SplitDirection | undefined) || "horizontal";
  const isVertical = direction === "vertical";

  const initialRatio = useMemo<[number, number]>(() => {
    const rawRatio = node.props?.ratio;
    if (Array.isArray(rawRatio) && rawRatio.length === 2) {
      return [Number(rawRatio[0]), Number(rawRatio[1])];
    }
    return [50, 50];
  }, [node.props?.ratio]);

  const [ratio, setRatio] = useState<[number, number]>(initialRatio);
  const containerRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);

  const minSizes = (node.props?.minSizes as number[] | undefined) || [10, 10];
  const minLeft = minSizes[0] ?? 10;
  const minRight = minSizes[1] ?? 10;

  const leftChild = node.children?.[0];
  const rightChild = node.children?.[1];

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      isDraggingRef.current = true;

      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (!isDraggingRef.current) return;

        let percent: number;
        if (isVertical) {
          const offsetY = moveEvent.clientY - rect.top;
          percent = (offsetY / rect.height) * 100;
        } else {
          const offsetX = moveEvent.clientX - rect.left;
          percent = (offsetX / rect.width) * 100;
        }

        const clamped = Math.max(minLeft, Math.min(100 - minRight, Math.round(percent * 10) / 10));
        const newRatio: [number, number] = [clamped, Math.round((100 - clamped) * 10) / 10];

        setRatio(newRatio);
        onResize?.(newRatio);
      };

      const handlePointerUp = () => {
        isDraggingRef.current = false;
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
    },
    [isVertical, minLeft, minRight, onResize],
  );

  return (
    <div
      ref={containerRef}
      data-testid={`container-${node.id}`}
      className={cn(
        "layout-split flex w-full h-full min-h-0",
        isVertical ? "flex-col" : "flex-row",
        node.props?.className as string | undefined,
        className,
      )}
    >
      <div
        className="split-pane-left flex-1 min-w-0 min-h-0 overflow-auto"
        style={{ flexBasis: `${ratio[0]}%` }}
      >
        {leftChild ? (
          renderChild ? (
            renderChild(leftChild)
          ) : (
            <WidgetOutlet node={leftChild} depth={depth + 1} maxDepth={maxDepth} />
          )
        ) : (
          <div className="empty-pane text-secondary text-sm p-4 border border-dashed border-line rounded">
            Empty Left Pane
          </div>
        )}
      </div>

      <div
        role="separator"
        aria-orientation={isVertical ? "horizontal" : "vertical"}
        aria-valuenow={Math.round(ratio[0])}
        onPointerDown={handlePointerDown}
        className={cn(
          "split-resizer select-none transition-colors touch-none cursor-col-resize",
          isVertical
            ? "h-1 w-full cursor-row-resize bg-line hover:bg-line-focus active:bg-line-focus bg-gray-300 hover:bg-blue-400"
            : "w-1 h-full cursor-col-resize bg-line hover:bg-line-focus active:bg-line-focus bg-gray-300 hover:bg-blue-400",
        )}
      />

      <div
        className="split-pane-right flex-1 min-w-0 min-h-0 overflow-auto"
        style={{ flexBasis: `${ratio[1]}%` }}
      >
        {rightChild ? (
          renderChild ? (
            renderChild(rightChild)
          ) : (
            <WidgetOutlet node={rightChild} depth={depth + 1} maxDepth={maxDepth} />
          )
        ) : (
          <div className="empty-pane text-secondary text-sm p-4 border border-dashed border-line rounded">
            Empty Right Pane
          </div>
        )}
      </div>
    </div>
  );
}

export default SplitContainer;
