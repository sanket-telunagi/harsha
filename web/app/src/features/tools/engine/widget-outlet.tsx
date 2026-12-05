import type React from "react";
import { createContext, useContext } from "react";
import type { LayoutNode, WidgetInstanceNode } from "../ast";
import { getContainerKind } from "../ast";
import { GridContainer, SplitContainer, StackContainer, TabsContainer } from "./containers";
import { WidgetErrorBoundary, WidgetErrorFallback } from "./widget-error-fallback";

// ===========================================================================
// Registry & Manifest Types
// ===========================================================================

export interface WidgetManifest {
  widgetId: string;
  name: string;
  category: "database" | "api" | "monitoring" | string;
  component: React.ComponentType<{ node: WidgetInstanceNode }>;
  inputs?: Record<string, { type: string; default?: unknown }>;
  outputs?: Record<string, { type: string }>;
}

export type WidgetRegistry = Record<string, WidgetManifest>;

export const WidgetRegistryContext = createContext<WidgetRegistry | null>(null);

export function useWidgetRegistry(): WidgetRegistry {
  const ctx = useContext(WidgetRegistryContext);
  return ctx ?? DEFAULT_WIDGET_REGISTRY;
}

// Global registry instance populated by built-in widgets or runtime plugins
export const DEFAULT_WIDGET_REGISTRY: WidgetRegistry = {};

export function registerWidgetManifest(manifest: WidgetManifest): void {
  DEFAULT_WIDGET_REGISTRY[manifest.widgetId] = manifest;
}

// Re-export containers for drop-in compatibility
export { GridContainer, SplitContainer, StackContainer, TabsContainer };

// ===========================================================================
// Universal Recursive <WidgetOutlet /> Component
// ===========================================================================

export interface WidgetOutletProps {
  node: LayoutNode;
  depth?: number;
  maxDepth?: number;
  registry?: WidgetRegistry;
}

/**
 * Universal AST resolver component. Recursively traverses the LayoutNode AST,
 * dispatching containers to their respective components and mounting widgets
 * resolved from the widget registry with isolated error boundaries.
 */
export function WidgetOutlet({ node, depth = 0, maxDepth = 100, registry }: WidgetOutletProps) {
  // Prevent stack overflow in recursive hierarchies
  if (depth > maxDepth) {
    return (
      <WidgetErrorFallback
        widgetId={node.id}
        error={`Maximum nesting depth (${maxDepth}) exceeded`}
      />
    );
  }

  // 1. Container Node Dispatch
  if (node.type === "container") {
    const kind = getContainerKind(node);
    switch (kind) {
      case "stack":
        return <StackContainer node={node} depth={depth} maxDepth={maxDepth} />;
      case "grid":
        return <GridContainer node={node} depth={depth} maxDepth={maxDepth} />;
      case "tabs":
        return <TabsContainer node={node} depth={depth} maxDepth={maxDepth} />;
      case "split":
        return <SplitContainer node={node} depth={depth} maxDepth={maxDepth} />;
      default:
        return (
          <WidgetErrorFallback
            widgetId={node.id || "unknown-container"}
            error={`Invalid container type: ${String(kind)}`}
          />
        );
    }
  }

  // 2. Widget Node Resolution
  const activeRegistry = registry ?? useContext(WidgetRegistryContext) ?? DEFAULT_WIDGET_REGISTRY;
  const manifest = activeRegistry[node.widgetId];

  if (!manifest) {
    return <WidgetErrorFallback widgetId={node.widgetId} error="Widget not found in registry" />;
  }

  const Component = manifest.component;

  return (
    <WidgetErrorBoundary widgetId={node.widgetId}>
      <Component node={node} />
    </WidgetErrorBoundary>
  );
}

export default WidgetOutlet;
