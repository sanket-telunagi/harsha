/**
 * Marimo-style Reactive Parameter Binding Resolver & DAG Engine.
 *
 * Provides safe expression evaluation (without eval()), dependency extraction,
 * Directed Acyclic Graph (DAG) construction, cycle detection, and topological ordering.
 */

import type { StateSnapshot } from "./tool-state-store";

/**
 * Resolves a nested property path within an object safely.
 */
function getPathValue(target: unknown, path: string): unknown {
  if (!target || typeof target !== "object") return undefined;
  if (!path) return target;

  const parts = path.split(".");
  let curr: any = target;
  for (const part of parts) {
    if (curr === null || curr === undefined || typeof curr !== "object") {
      return undefined;
    }
    curr = curr[part];
  }
  return curr;
}

/**
 * Evaluates a string expression against the given state snapshot without using eval().
 *
 * Supported formats:
 * - "$state.path.to.val": references dynamic runtime state
 * - "$vars.path.to.val": references tool configuration variables
 * - "$nodeState.nodeId.path": references per-widget isolated state
 * - ":param_name": short syntax referencing $state with fallback to $vars
 * - "{{$state.path}}" or "{{param}}": exact mustache syntax (preserves original type)
 * - "https://{{$vars.host}}:{{$vars.port}}/api/{{$state.id}}": string interpolation
 * - Any static string literal: returned as-is
 */
export function resolveBinding(expr: string | undefined, snapshot: StateSnapshot): unknown {
  if (expr === undefined || expr === null || expr === "") {
    return undefined;
  }

  // 1. Direct scoped references
  if (expr.startsWith("$state.")) {
    return getPathValue(snapshot.$state, expr.slice(7));
  }
  if (expr.startsWith("$vars.")) {
    return getPathValue(snapshot.$vars, expr.slice(6));
  }
  if (expr.startsWith("$nodeState.")) {
    const parts = expr.slice(11).split(".");
    const nodeId = parts[0];
    if (!nodeId) return undefined;
    const nodeState = snapshot.$nodeState[nodeId];
    if (!nodeState) return undefined;
    return parts.length > 1 ? getPathValue(nodeState, parts.slice(1).join(".")) : nodeState;
  }

  // 2. Colon prefix: :param_name
  if (expr.startsWith(":")) {
    const key = expr.slice(1);
    const stateVal = getPathValue(snapshot.$state, key);
    if (stateVal !== undefined) return stateVal;
    return getPathValue(snapshot.$vars, key);
  }

  // 3. Exact single mustache: {{...}}
  const exactMatch = expr.match(/^\{\{\s*(.*?)\s*\}\}$/);
  if (exactMatch) {
    const inner = exactMatch[1]!;
    if (inner.startsWith("$state.")) {
      return getPathValue(snapshot.$state, inner.slice(7));
    }
    if (inner.startsWith("$vars.")) {
      return getPathValue(snapshot.$vars, inner.slice(6));
    }
    const stateVal = getPathValue(snapshot.$state, inner);
    if (stateVal !== undefined) return stateVal;
    return getPathValue(snapshot.$vars, inner);
  }

  // 4. String interpolation with embedded mustache tags
  if (expr.includes("{{") && expr.includes("}}")) {
    return expr.replace(/\{\{\s*(.*?)\s*\}\}/g, (_, inner) => {
      let val: unknown;
      if (inner.startsWith("$state.")) {
        val = getPathValue(snapshot.$state, inner.slice(7));
      } else if (inner.startsWith("$vars.")) {
        val = getPathValue(snapshot.$vars, inner.slice(6));
      } else {
        val = getPathValue(snapshot.$state, inner) ?? getPathValue(snapshot.$vars, inner);
      }
      return val !== undefined && val !== null ? String(val) : "";
    });
  }

  // 5. Static string fallback
  return expr;
}

/**
 * Normalizes an expression key into a canonical variable path (e.g. "$state.foo" or "$vars.bar").
 */
function normalizeVarKey(key: string): string {
  const trimmed = key.trim();
  if (
    trimmed.startsWith("$state.") ||
    trimmed.startsWith("$vars.") ||
    trimmed.startsWith("$nodeState.")
  ) {
    return trimmed;
  }
  if (trimmed.startsWith(":")) {
    return `$state.${trimmed.slice(1)}`;
  }
  return `$state.${trimmed}`;
}

/**
 * Extracts all state variable dependencies referenced in an expression.
 */
export function extractDependencies(expr: string | undefined): string[] {
  if (!expr || typeof expr !== "string") return [];

  const deps = new Set<string>();

  // 1. Direct prefix
  if (expr.startsWith("$state.") || expr.startsWith("$vars.") || expr.startsWith("$nodeState.")) {
    deps.add(expr);
    return Array.from(deps);
  }

  // 2. Colon prefix
  if (expr.startsWith(":")) {
    deps.add(`$state.${expr.slice(1)}`);
    return Array.from(deps);
  }

  // 3. Mustache tags
  const regex = /\{\{\s*(.*?)\s*\}\}/g;
  let match: RegExpExecArray | null;
  let foundMustache = false;

  while ((match = regex.exec(expr)) !== null) {
    foundMustache = true;
    const inner = match[1]!.trim();
    deps.add(normalizeVarKey(inner));
  }

  if (foundMustache) {
    return Array.from(deps);
  }

  return [];
}

/**
 * Minimal interface representing AST nodes for dependency graph construction.
 */
export interface GenericAstNode {
  id: string;
  type: string;
  children?: GenericAstNode[];
  inputBindings?: Record<string, string>;
  outputBindings?: Record<string, string>;
  config?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Directed Acyclic Graph (DAG) metadata representation.
 */
export interface DependencyGraph {
  /** Variable path -> Set of widget node IDs that consume it */
  variableToConsumers: Map<string, Set<string>>;
  /** Widget node ID -> Set of variable paths it produces (outputs) */
  nodeToOutputs: Map<string, Set<string>>;
  /** Widget node ID -> Set of variable paths it consumes (inputs) */
  nodeToInputs: Map<string, Set<string>>;
  /** Widget node ID -> Set of upstream widget node IDs it depends on */
  nodeDependencies: Map<string, Set<string>>;
  /** All detected nodes indexed by ID */
  nodesById: Map<string, GenericAstNode>;
}

/**
 * Recursively flattens an AST tree to collect all widget leaf nodes.
 */
function collectWidgetNodes(node: GenericAstNode, acc: GenericAstNode[]): void {
  if (node.type === "widget" || !node.children) {
    acc.push(node);
    return;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      collectWidgetNodes(child, acc);
    }
  }
}

/**
 * Builds a reactive dependency graph (DAG) from an AST node hierarchy.
 */
export function buildDependencyGraph(
  rootOrNodes: GenericAstNode | GenericAstNode[],
): DependencyGraph {
  const nodes: GenericAstNode[] = [];
  if (Array.isArray(rootOrNodes)) {
    for (const n of rootOrNodes) {
      collectWidgetNodes(n, nodes);
    }
  } else {
    collectWidgetNodes(rootOrNodes, nodes);
  }

  const variableToConsumers = new Map<string, Set<string>>();
  const nodeToOutputs = new Map<string, Set<string>>();
  const nodeToInputs = new Map<string, Set<string>>();
  const nodeDependencies = new Map<string, Set<string>>();
  const nodesById = new Map<string, GenericAstNode>();

  // Initialize data structures
  for (const node of nodes) {
    nodesById.set(node.id, node);
    nodeToOutputs.set(node.id, new Set());
    nodeToInputs.set(node.id, new Set());
    nodeDependencies.set(node.id, new Set());
  }

  // 1. Process outputs (producers)
  const variableToProducer = new Map<string, string>();
  for (const node of nodes) {
    if (node.outputBindings) {
      for (const targetExpr of Object.values(node.outputBindings)) {
        const canonical = normalizeVarKey(targetExpr);
        nodeToOutputs.get(node.id)!.add(canonical);
        variableToProducer.set(canonical, node.id);
      }
    }
  }

  // 2. Process inputs (consumers) and wire node-to-node edges
  for (const node of nodes) {
    if (node.inputBindings) {
      for (const expr of Object.values(node.inputBindings)) {
        const deps = extractDependencies(expr);
        for (const dep of deps) {
          const canonical = normalizeVarKey(dep);
          nodeToInputs.get(node.id)!.add(canonical);

          if (!variableToConsumers.has(canonical)) {
            variableToConsumers.set(canonical, new Set());
          }
          variableToConsumers.get(canonical)!.add(node.id);

          // If another widget produces this variable, add edge (producer -> consumer)
          const producerId = variableToProducer.get(canonical);
          if (producerId && producerId !== node.id) {
            nodeDependencies.get(node.id)!.add(producerId);
          }
        }
      }
    }
  }

  return {
    variableToConsumers,
    nodeToOutputs,
    nodeToInputs,
    nodeDependencies,
    nodesById,
  };
}

/**
 * Detects cycles in the dependency graph using DFS.
 * Returns a list of cycle paths (e.g. [["nodeA", "nodeB", "nodeA"]]).
 */
export function detectCycles(graph: DependencyGraph): string[][] {
  const visited = new Set<string>();
  const recStack = new Set<string>();
  const cycles: string[][] = [];

  function dfs(nodeId: string, path: string[]) {
    visited.add(nodeId);
    recStack.add(nodeId);
    path.push(nodeId);

    const deps = graph.nodeDependencies.get(nodeId);
    if (deps) {
      for (const depId of deps) {
        if (!visited.has(depId)) {
          dfs(depId, [...path]);
        } else if (recStack.has(depId)) {
          const cycleStartIndex = path.indexOf(depId);
          if (cycleStartIndex !== -1) {
            cycles.push([...path.slice(cycleStartIndex), depId]);
          }
        }
      }
    }

    recStack.delete(nodeId);
  }

  for (const nodeId of graph.nodesById.keys()) {
    if (!visited.has(nodeId)) {
      dfs(nodeId, []);
    }
  }

  return cycles;
}

/**
 * Checks whether the dependency graph contains any cycles.
 */
export function hasCycle(graph: DependencyGraph): boolean {
  return detectCycles(graph).length > 0;
}

/**
 * Returns a topological ordering of widget nodes (producers evaluate before consumers).
 * If cycles are detected, breaks them gracefully to provide a safe best-effort order.
 */
export function getExecutionOrder(graph: DependencyGraph): string[] {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, Set<string>>();

  for (const nodeId of graph.nodesById.keys()) {
    inDegree.set(nodeId, 0);
    adj.set(nodeId, new Set());
  }

  // In graph.nodeDependencies, nodeDependencies(consumer) contains producer
  // So edge is producer -> consumer
  for (const [consumerId, producers] of graph.nodeDependencies.entries()) {
    for (const producerId of producers) {
      if (adj.has(producerId)) {
        adj.get(producerId)!.add(consumerId);
        inDegree.set(consumerId, (inDegree.get(consumerId) || 0) + 1);
      }
    }
  }

  const queue: string[] = [];
  for (const [nodeId, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(nodeId);
    }
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    order.push(curr);

    const neighbors = adj.get(curr);
    if (neighbors) {
      for (const neighbor of neighbors) {
        const remaining = (inDegree.get(neighbor) || 1) - 1;
        inDegree.set(neighbor, remaining);
        if (remaining === 0) {
          queue.push(neighbor);
        }
      }
    }
  }

  // Graceful fallback if there are remaining nodes trapped in a cycle
  if (order.length < graph.nodesById.size) {
    for (const nodeId of graph.nodesById.keys()) {
      if (!order.includes(nodeId)) {
        order.push(nodeId);
      }
    }
  }

  return order;
}

/**
 * Resolves all bound inputs for a widget node against the current state snapshot,
 * merging with static config values.
 */
export function resolveWidgetInputs(
  config: Record<string, unknown> = {},
  inputBindings: Record<string, string> = {},
  snapshot: StateSnapshot,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...config };

  for (const [propName, expr] of Object.entries(inputBindings)) {
    const val = resolveBinding(expr, snapshot);
    if (val !== undefined) {
      resolved[propName] = val;
    }
  }

  return resolved;
}
