import React from "react";
import { cn } from "@/lib/utils";
import type { ContainerInstanceNode, LayoutNode } from "../../ast";
import { WidgetOutlet } from "../widget-outlet";

export interface GridContainerProps {
  node: ContainerInstanceNode;
  depth?: number;
  maxDepth?: number;
  className?: string;
  renderChild?: (child: LayoutNode) => React.ReactNode;
}

/**
 * GridContainer: CSS Grid layout container arranging child widgets into multi-column layouts
 * (1 to 12 columns), configurable row and column gaps, and empty drop slot fallback.
 * Recursively mounts children via <WidgetOutlet />.
 */
export function GridContainer({
  node,
  depth = 0,
  maxDepth = 100,
  className,
  renderChild,
}: GridContainerProps) {
  const cols = Math.min(12, Math.max(1, Number(node.props?.columns) || 2));
  const gap = node.props?.gap ?? 8;
  const rowGap = node.props?.rowGap;
  const columnGap = node.props?.columnGap;

  const gapValue =
    typeof gap === "number" ? `${gap}px` : /^\d+$/.test(String(gap)) ? `${gap}px` : gap;

  const style: React.CSSProperties = {
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    gap: gapValue as React.CSSProperties["gap"],
    ...(rowGap !== undefined && {
      rowGap: (typeof rowGap === "number"
        ? `${rowGap}px`
        : rowGap) as React.CSSProperties["rowGap"],
    }),
    ...(columnGap !== undefined && {
      columnGap: (typeof columnGap === "number"
        ? `${columnGap}px`
        : columnGap) as React.CSSProperties["columnGap"],
    }),
    ...(node.props?.style as React.CSSProperties | undefined),
  };

  const isEmpty = !node.children || node.children.length === 0;

  return (
    <div
      data-testid={`container-${node.id}`}
      className={cn(
        "layout-grid grid w-full",
        node.props?.className as string | undefined,
        className,
      )}
      style={style}
    >
      {isEmpty ? (
        <div
          data-testid="drop-target-empty"
          className="empty-drop-slot col-span-full flex items-center justify-center border-dashed border-2 border-line border-gray-300 p-4 rounded text-sm text-secondary hover:border-line-focus transition-colors cursor-pointer w-full text-center text-gray-500"
        >
          + Add Widget Here
        </div>
      ) : (
        node.children.map((child) => (
          <React.Fragment key={child.id}>
            {renderChild ? (
              renderChild(child)
            ) : (
              <WidgetOutlet node={child} depth={depth + 1} maxDepth={maxDepth} />
            )}
          </React.Fragment>
        ))
      )}
    </div>
  );
}

export default GridContainer;
