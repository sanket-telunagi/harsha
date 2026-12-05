import type React from "react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { ContainerInstanceNode, LayoutNode } from "../../ast";
import { WidgetOutlet } from "../widget-outlet";

export type TabPlacement = "top" | "bottom" | "left";

export interface TabItemMeta {
  id: string;
  label: string;
  icon?: string;
  disabled?: boolean;
}

export interface TabsContainerProps {
  node: ContainerInstanceNode;
  depth?: number;
  maxDepth?: number;
  className?: string;
  renderChild?: (child: LayoutNode) => React.ReactNode;
}

/**
 * TabsContainer: Tabbed navigation container rendering tab headers and active child panel.
 * Supports metadata-driven tabs or child-derived titles, customizable placement (top, bottom, left),
 * and recursive mounting of active panel via <WidgetOutlet />.
 */
export function TabsContainer({
  node,
  depth = 0,
  maxDepth = 100,
  className,
  renderChild,
}: TabsContainerProps) {
  const defaultTab = (node.props?.defaultTab as string | undefined) || node.children?.[0]?.id || "";
  const [activeTab, setActiveTab] = useState(defaultTab);
  const tabPlacement = (node.props?.tabPlacement as TabPlacement | undefined) || "top";

  const activeChild = node.children?.find((c) => c.id === activeTab) || node.children?.[0];
  const metadataMap = useMemo(() => {
    const map = new Map<string, TabItemMeta>();
    const rawTabs = node.props?.tabs as TabItemMeta[] | undefined;
    if (rawTabs && Array.isArray(rawTabs)) {
      for (const t of rawTabs) {
        map.set(t.id, t);
      }
    }
    return map;
  }, [node.props?.tabs]);

  const isEmpty = !node.children || node.children.length === 0;

  if (isEmpty) {
    return (
      <div
        data-testid={`container-${node.id}`}
        className={cn(
          "layout-tabs flex flex-col w-full",
          node.props?.className as string | undefined,
          className,
        )}
      >
        <div
          data-testid="drop-target-empty"
          className="empty-drop-slot flex items-center justify-center border-dashed border-2 border-line border-gray-300 p-4 rounded text-sm text-secondary hover:border-line-focus transition-colors cursor-pointer w-full text-center text-gray-500"
        >
          + Add Widget Here
        </div>
      </div>
    );
  }

  const isLeft = tabPlacement === "left";
  const isBottom = tabPlacement === "bottom";

  return (
    <div
      data-testid={`container-${node.id}`}
      className={cn(
        "layout-tabs flex w-full",
        isLeft ? "flex-row" : "flex-col",
        node.props?.className as string | undefined,
        className,
      )}
    >
      <div
        role="tablist"
        aria-orientation={isLeft ? "vertical" : "horizontal"}
        className={cn(
          "tab-headers flex border-line border-gray-200",
          isLeft
            ? "flex-col border-r pr-2 min-w-40"
            : isBottom
              ? "order-last border-t pt-2"
              : "border-b pb-0",
        )}
      >
        {node.children.map((child, idx) => {
          const isSelected = child.id === activeTab;
          const meta = metadataMap.get(child.id);
          const label = child.title || meta?.label || `Tab ${idx + 1}`;
          const isDisabled = meta?.disabled;

          return (
            <button
              key={child.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              disabled={isDisabled}
              data-tab-id={child.id}
              onClick={() => setActiveTab(child.id)}
              className={cn(
                "tab-btn px-4 py-2 text-sm transition-colors cursor-pointer select-none",
                isSelected
                  ? "active-tab border-b-2 border-line-focus border-blue-500 font-bold text-primary"
                  : "text-secondary hover:text-primary border-b-2 border-transparent",
                isDisabled && "opacity-50 cursor-not-allowed pointer-events-none",
              )}
            >
              {meta?.icon && <span className="tab-icon mr-2">{meta.icon}</span>}
              {label}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" className="tab-panel p-4 flex-1 min-w-0 min-h-0">
        {activeChild &&
          (renderChild ? (
            renderChild(activeChild)
          ) : (
            <WidgetOutlet node={activeChild} depth={depth + 1} maxDepth={maxDepth} />
          ))}
      </div>
    </div>
  );
}

export default TabsContainer;
