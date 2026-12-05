/**
 * AST Data Models and Types for Tools & Widgets Gallery Layout Engine.
 *
 * Implements the block tree AST specification supporting polymorphic nodes
 * (WidgetInstanceNode, ContainerInstanceNode) under the discriminated union
 * LayoutNode ('type').
 */

export type LayoutNodeType = "widget" | "container";
export type ContainerKind = "stack" | "grid" | "tabs" | "split";
export type ContainerType = ContainerKind;
export type ToolVisibility = "private" | "shared" | "team" | "public";
export type StackDirection = "horizontal" | "vertical";
export type StackAlign = "stretch" | "start" | "center" | "end";
export type TabPlacement = "top" | "bottom" | "left";
export type VariableType = "string" | "secret" | "number" | "boolean";

export interface VariableDefinition {
  type: VariableType;
  defaultValue?: unknown;
  description?: string;
  required?: boolean;
}

export interface ContainerProps {
  direction?: StackDirection;
  columns?: number;
  gap?: number;
  rowGap?: number;
  align?: StackAlign;
  defaultTab?: string;
  tabPlacement?: TabPlacement;
  ratio?: number[];
  minSizes?: number[];
  [key: string]: unknown;
}

export interface WidgetInstanceNode {
  id: string;
  type: "widget";
  widgetId: string;
  title?: string;
  /** Primary configuration bag matching backend models and canvas inspector */
  config?: Record<string, unknown>;
  /** Dual-compatibility alias for config */
  props?: Record<string, unknown>;
  /** Primary reactive input bindings (e.g. { query: "$state.selectedQuery" }) */
  inputBindings?: Record<string, string>;
  /** Dual-compatibility alias for inputBindings */
  inputs?: Record<string, string>;
  /** Primary reactive output bindings (e.g. { onSelectRow: "$state.selectedRow" }) */
  outputBindings?: Record<string, string>;
  /** Dual-compatibility alias for outputBindings */
  outputs?: Record<string, string>;
}

export interface ContainerInstanceNode {
  id: string;
  type: "container";
  /** Primary container kind identifier */
  containerType: ContainerKind;
  /** Dual-compatibility alias for containerType */
  containerKind?: ContainerKind;
  title?: string;
  props: ContainerProps | Record<string, unknown>;
  children: LayoutNode[];
}

export type LayoutNode = WidgetInstanceNode | ContainerInstanceNode;

export interface BackendScriptConfig {
  runtime: "python" | "typescript";
  code: string;
  timeoutSeconds?: number;
}

export interface CustomToolDefinition {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  visibility: ToolVisibility;
  ownerUserId: string;
  teamId: string;
  layout: ContainerInstanceNode;
  variables?: Record<string, VariableDefinition>;
  backendScript?: BackendScriptConfig;
  createdAt?: number;
  updatedAt?: number;
}

// ---------------------------------------------------------------------------
// Helper Accessors & Normalizers
// ---------------------------------------------------------------------------

/**
 * Returns the effective props/config map for a widget node.
 */
export function getWidgetProps(node: WidgetInstanceNode): Record<string, unknown> {
  return node.props ?? node.config ?? {};
}

/**
 * Returns the effective input bindings map for a widget node.
 */
export function getWidgetInputs(node: WidgetInstanceNode): Record<string, string> {
  return node.inputs ?? node.inputBindings ?? {};
}

/**
 * Returns the effective output bindings map for a widget node.
 */
export function getWidgetOutputs(node: WidgetInstanceNode): Record<string, string> {
  return node.outputs ?? node.outputBindings ?? {};
}

/**
 * Returns the normalized container kind ("stack" | "grid" | "tabs" | "split").
 */
export function getContainerKind(node: ContainerInstanceNode): ContainerKind {
  return (node.containerKind ?? node.containerType ?? "stack") as ContainerKind;
}

/**
 * Type guard for WidgetInstanceNode.
 */
export function isWidgetNode(node: LayoutNode): node is WidgetInstanceNode {
  return node.type === "widget";
}

/**
 * Type guard for ContainerInstanceNode.
 */
export function isContainerNode(node: LayoutNode): node is ContainerInstanceNode {
  return node.type === "container";
}

/**
 * Checks if targetId is an ancestor of or identical to candidateNode to prevent cyclic hierarchies.
 */
export function isDescendant(targetId: string, candidateNode: LayoutNode): boolean {
  if (candidateNode.id === targetId) return true;
  if (candidateNode.type === "container") {
    return candidateNode.children.some((child) => isDescendant(targetId, child));
  }
  return false;
}

/**
 * Recursively searches for a node by ID anywhere in the AST tree.
 */
export function findNodeById(root: LayoutNode, id: string): LayoutNode | null {
  if (root.id === id) return root;
  if (root.type === "container") {
    for (const child of root.children) {
      const found = findNodeById(child, id);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Finds the parent container node of a specific child node ID.
 */
export function findParentNode(root: LayoutNode, childId: string): ContainerInstanceNode | null {
  if (root.type !== "container") return null;
  for (const child of root.children) {
    if (child.id === childId) return root;
    if (child.type === "container") {
      const parent = findParentNode(child, childId);
      if (parent) return parent;
    }
  }
  return null;
}

/**
 * Collects all unique widgetIds referenced in an AST tree.
 */
export function collectWidgetIds(root: LayoutNode): string[] {
  const ids = new Set<string>();
  traverseAst(root, (node) => {
    if (node.type === "widget") {
      ids.add(node.widgetId);
    }
  });
  return Array.from(ids);
}

/**
 * Traverses an AST tree in pre-order with parent and depth tracking.
 */
export function traverseAst(
  root: LayoutNode,
  callback: (
    node: LayoutNode,
    parent: ContainerInstanceNode | null,
    depth: number,
  ) => void | boolean,
  parent: ContainerInstanceNode | null = null,
  depth = 0,
): void {
  const shouldContinue = callback(root, parent, depth);
  if (shouldContinue === false) return;

  if (root.type === "container") {
    for (const child of root.children) {
      traverseAst(child, callback, root, depth + 1);
    }
  }
}

/**
 * Validates the AST tree structure, schema integrity, and depth limits.
 */
export function validateAst(
  root: unknown,
  options: { maxDepth?: number } = {},
): { valid: boolean; errors: string[] } {
  const maxDepth = options.maxDepth ?? 100;
  const errors: string[] = [];
  const seenIds = new Set<string>();

  function validateNode(node: unknown, depth: number, path: string): void {
    if (!node || typeof node !== "object") {
      errors.push(`${path}: Node must be a non-null object`);
      return;
    }

    const n = node as Record<string, unknown>;
    if (typeof n["id"] !== "string" || !n["id"].trim()) {
      errors.push(`${path}: Missing or invalid "id" field`);
    } else {
      if (seenIds.has(n["id"])) {
        errors.push(`${path}: Duplicate node id "${n["id"]}"`);
      }
      seenIds.add(n["id"]);
    }

    if (depth > maxDepth) {
      errors.push(`${path}: Exceeded maximum hierarchy depth of ${maxDepth}`);
      return;
    }

    if (n["type"] === "widget") {
      if (typeof n["widgetId"] !== "string" || !n["widgetId"].trim()) {
        errors.push(`${path}: Widget node must have non-empty "widgetId"`);
      }
    } else if (n["type"] === "container") {
      const kind = (n["containerKind"] ?? n["containerType"]) as string | undefined;
      const validKinds = ["stack", "grid", "tabs", "split"];
      if (!kind || !validKinds.includes(kind)) {
        errors.push(
          `${path}: Container must specify containerKind/containerType as one of ${validKinds.join(", ")}`,
        );
      }
      if (!Array.isArray(n["children"])) {
        errors.push(`${path}: Container "children" must be an array`);
      } else {
        n["children"].forEach((child, index) => {
          validateNode(child, depth + 1, `${path}.children[${index}]`);
        });
      }
    } else {
      errors.push(`${path}: Unknown node type "${String(n["type"])}"`);
    }
  }

  validateNode(root, 0, "root");
  return {
    valid: errors.length === 0,
    errors,
  };
}
