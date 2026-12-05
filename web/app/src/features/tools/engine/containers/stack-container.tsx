import React from "react";
import { cn } from "@/lib/utils";
import type { ContainerInstanceNode, LayoutNode } from "../../ast";
import { WidgetOutlet } from "../widget-outlet";

export type StackDirection = "horizontal" | "vertical";
export type StackAlign = "stretch" | "start" | "center" | "end";
export type StackJustify = "start" | "center" | "end" | "between";

export interface StackContainerProps {
  node: ContainerInstanceNode;
  depth?: number;
  maxDepth?: number;
  className?: string;
  renderChild?: (child: LayoutNode) => React.ReactNode;
}

const ALIGN_MAP: Record<StackAlign, string> = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
};

const JUSTIFY_MAP: Record<StackJustify, string> = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
};

/**
 * StackContainer: Flexbox layout container supporting vertical/horizontal layout,
 * customizable gap spacing, alignment, and justification.
 * Recursively mounts children via <WidgetOutlet />.
 */
export function StackContainer({
  node,
  depth = 0,
  maxDepth = 100,
  className,
  renderChild,
}: StackContainerProps) {
  const direction = (node.props?.direction as StackDirection) || "vertical";
  const gap = node.props?.gap ?? 8;
  const align = node.props?.align as StackAlign | undefined;
  const justify = node.props?.justify as StackJustify | undefined;

  const gapValue =
    typeof gap === "number" ? `${gap}px` : /^\d+$/.test(String(gap)) ? `${gap}px` : gap;

  const isHorizontal = direction === "horizontal";
  const dirClass = isHorizontal ? "flex-row" : "flex-col";
  const alignClass = align ? ALIGN_MAP[align] : undefined;
  const justifyClass = justify ? JUSTIFY_MAP[justify] : undefined;

  const style: React.CSSProperties = {
    gap: gapValue as React.CSSProperties["gap"],
    ...(node.props?.style as React.CSSProperties | undefined),
  };

  const isEmpty = !node.children || node.children.length === 0;

  return (
    <div
      data-testid={`container-${node.id}`}
      className={cn(
        "layout-stack flex w-full",
        dirClass,
        alignClass,
        justifyClass,
        node.props?.className as string | undefined,
        className,
      )}
      style={style}
    >
      {isEmpty ? (
        <div
          data-testid="drop-target-empty"
          className="empty-drop-slot flex items-center justify-center border-dashed border-2 border-line border-gray-300 p-4 rounded text-sm text-secondary hover:border-line-focus transition-colors cursor-pointer w-full text-center text-gray-500"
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

export default StackContainer;
