/**
 * Scoped Reactive State Store for Tools & Widgets Gallery.
 *
 * Implements a flicker-free, tearing-free reactive store compatible with React 19's
 * `useSyncExternalStore`. Manages tool-level configuration variables ($vars), dynamic
 * widget runtime values ($state), and per-widget isolated state ($nodeState).
 */

export interface StateSnapshot {
  /** Dynamic runtime values published by widgets (e.g. query_result, selected_row, form_data) */
  readonly $state: Readonly<Record<string, unknown>>;
  /** Tool-level configuration variables (e.g. api_base_url, db_connection) */
  readonly $vars: Readonly<Record<string, unknown>>;
  /** Per-widget-node private/isolated state keyed by nodeId */
  readonly $nodeState: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Monotonically increasing revision counter for tearing-free change detection */
  readonly version: number;
}

export interface ToolStateStoreOptions {
  initialVars?: Record<string, unknown>;
  initialValues?: Record<string, unknown>;
  initialNodeState?: Record<string, Record<string, unknown>>;
}

/**
 * Utility to check equality to prevent redundant re-renders and cyclic cascade loops.
 */
function isShallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (
      !Object.hasOwn(b, key) ||
      (a as Record<string, unknown>)[key] !== (b as Record<string, unknown>)[key]
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Resolves a dotted path (e.g. "user.profile.name") within an object.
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
 * Immutably updates a dotted path inside an object, returning a new root object reference.
 */
function setPathValue(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
): Record<string, unknown> {
  const parts = path.split(".");
  if (parts.length === 1) {
    const key = parts[0]!;
    if (Object.is(target[key], value)) return target;
    return { ...target, [key]: value };
  }

  const [head, ...rest] = parts;
  const child =
    typeof target[head!] === "object" && target[head!] !== null
      ? { ...(target[head!] as Record<string, unknown>) }
      : {};

  const updatedChild = setPathValue(child, rest.join("."), value);
  if (target[head!] === updatedChild) return target;

  return {
    ...target,
    [head!]: updatedChild,
  };
}

export class ToolStateStore {
  private snapshot: StateSnapshot;
  private listeners: Set<() => void> = new Set();

  constructor(options?: ToolStateStoreOptions | Record<string, unknown>) {
    let initialVars: Record<string, unknown> = {};
    let initialValues: Record<string, unknown> = {};
    let initialNodeState: Record<string, Record<string, unknown>> = {};

    if (options && typeof options === "object") {
      if ("initialVars" in options || "initialValues" in options || "initialNodeState" in options) {
        const opts = options as ToolStateStoreOptions;
        initialVars = opts.initialVars ? { ...opts.initialVars } : {};
        initialValues = opts.initialValues ? { ...opts.initialValues } : {};
        initialNodeState = opts.initialNodeState ? { ...opts.initialNodeState } : {};
      } else {
        // Backward-compatibility: single object passed is treated as initialVars
        initialVars = { ...options };
      }
    }

    this.snapshot = {
      $state: Object.freeze(initialValues),
      $vars: Object.freeze(initialVars),
      $nodeState: Object.freeze(initialNodeState),
      version: 0,
    };
  }

  /**
   * Returns current immutable snapshot for React 19 `useSyncExternalStore`.
   */
  getSnapshot = (): StateSnapshot => {
    return this.snapshot;
  };

  /**
   * Subscribes a listener to store changes. Returns an unsubscribe callback.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Notifies all registered subscribers of state transitions.
   */
  private notifyListeners(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Normalizes a target path into scope and sub-path.
   * Examples:
   * - "$state.selectedRow" -> { scope: "$state", subPath: "selectedRow" }
   * - "$vars.api_url"      -> { scope: "$vars", subPath: "api_url" }
   * - "$nodeState.w1.page" -> { scope: "$nodeState", subPath: "w1.page" }
   * - ":param_name"        -> { scope: "$state", subPath: "param_name" }
   * - "query"              -> { scope: "$state", subPath: "query" }
   */
  private parsePath(path: string): { scope: "$state" | "$vars" | "$nodeState"; subPath: string } {
    const trimmed = path.trim();
    if (trimmed.startsWith("$state.")) {
      return { scope: "$state", subPath: trimmed.slice(7) };
    }
    if (trimmed.startsWith("$vars.")) {
      return { scope: "$vars", subPath: trimmed.slice(6) };
    }
    if (trimmed.startsWith("$nodeState.")) {
      return { scope: "$nodeState", subPath: trimmed.slice(11) };
    }
    if (trimmed.startsWith(":")) {
      return { scope: "$state", subPath: trimmed.slice(1) };
    }
    return { scope: "$state", subPath: trimmed };
  }

  /**
   * Retrieves a value from state or vars using a dotted path expression.
   */
  getValue(path: string): unknown {
    if (!path) return undefined;
    const { scope, subPath } = this.parsePath(path);

    if (scope === "$state") {
      return getPathValue(this.snapshot.$state, subPath);
    }
    if (scope === "$vars") {
      return getPathValue(this.snapshot.$vars, subPath);
    }
    if (scope === "$nodeState") {
      const parts = subPath.split(".");
      const nodeId = parts[0];
      if (!nodeId) return undefined;
      const nodeState = this.snapshot.$nodeState[nodeId];
      if (!nodeState) return undefined;
      return parts.length > 1 ? getPathValue(nodeState, parts.slice(1).join(".")) : nodeState;
    }

    return undefined;
  }

  /**
   * Sets a value in $state, $vars, or $nodeState.
   * Suppresses updates if the value is unchanged to prevent cyclic loops.
   */
  setValue(path: string, value: unknown): void {
    const { scope, subPath } = this.parsePath(path);
    const currentValue = this.getValue(path);

    // Suppression guard against cyclic loops and redundant re-renders
    if (isShallowEqual(currentValue, value)) {
      return;
    }

    let nextState = this.snapshot.$state;
    let nextVars = this.snapshot.$vars;
    let nextNodeState = this.snapshot.$nodeState;

    if (scope === "$state") {
      nextState = Object.freeze(
        setPathValue(this.snapshot.$state as Record<string, unknown>, subPath, value),
      );
    } else if (scope === "$vars") {
      nextVars = Object.freeze(
        setPathValue(this.snapshot.$vars as Record<string, unknown>, subPath, value),
      );
    } else if (scope === "$nodeState") {
      const parts = subPath.split(".");
      const nodeId = parts[0]!;
      const nodeCurrent = (this.snapshot.$nodeState[nodeId] || {}) as Record<string, unknown>;
      const updatedNode =
        parts.length > 1
          ? setPathValue(nodeCurrent, parts.slice(1).join("."), value)
          : (value as Record<string, unknown>);

      nextNodeState = Object.freeze({
        ...this.snapshot.$nodeState,
        [nodeId]: Object.freeze(updatedNode),
      });
    }

    this.snapshot = {
      $state: nextState,
      $vars: nextVars,
      $nodeState: nextNodeState,
      version: this.snapshot.version + 1,
    };

    this.notifyListeners();
  }

  /**
   * Backward-compatible alias for setting a variable in $state.
   */
  setVariable = (key: string, value: unknown): void => {
    this.setValue(`$state.${key}`, value);
  };

  /**
   * Applies multiple updates atomically with a single subscriber notification pass.
   */
  batchUpdate(updates: Record<string, unknown>): void {
    let hasChanges = false;
    let nextState = this.snapshot.$state as Record<string, unknown>;
    let nextVars = this.snapshot.$vars as Record<string, unknown>;
    const nextNodeState = { ...this.snapshot.$nodeState } as Record<
      string,
      Record<string, unknown>
    >;

    for (const [path, val] of Object.entries(updates)) {
      const { scope, subPath } = this.parsePath(path);
      const currVal = this.getValue(path);

      if (isShallowEqual(currVal, val)) {
        continue;
      }

      hasChanges = true;
      if (scope === "$state") {
        nextState = setPathValue(nextState, subPath, val);
      } else if (scope === "$vars") {
        nextVars = setPathValue(nextVars, subPath, val);
      } else if (scope === "$nodeState") {
        const parts = subPath.split(".");
        const nodeId = parts[0]!;
        const nodeCurrent = (nextNodeState[nodeId] || {}) as Record<string, unknown>;
        const updatedNode =
          parts.length > 1
            ? setPathValue(nodeCurrent, parts.slice(1).join("."), val)
            : (val as Record<string, unknown>);
        nextNodeState[nodeId] = updatedNode;
      }
    }

    if (!hasChanges) {
      return;
    }

    this.snapshot = {
      $state: Object.freeze(nextState),
      $vars: Object.freeze(nextVars),
      $nodeState: Object.freeze(nextNodeState),
      version: this.snapshot.version + 1,
    };

    this.notifyListeners();
  }

  /**
   * Sets isolated state for a specific widget node.
   */
  setNodeState(nodeId: string, nodeValues: Record<string, unknown>): void {
    const current = this.snapshot.$nodeState[nodeId];
    if (isShallowEqual(current, nodeValues)) {
      return;
    }

    this.snapshot = {
      ...this.snapshot,
      $nodeState: Object.freeze({
        ...this.snapshot.$nodeState,
        [nodeId]: Object.freeze({ ...nodeValues }),
      }),
      version: this.snapshot.version + 1,
    };

    this.notifyListeners();
  }

  /**
   * Gets isolated state for a specific widget node.
   */
  getNodeState(nodeId: string): Record<string, unknown> | undefined {
    return this.snapshot.$nodeState[nodeId];
  }

  /**
   * Emits an output event from a widget node, updating target state per outputBindings.
   */
  emitOutput = (
    bindings: Record<string, string> | undefined,
    eventName: string,
    payload: unknown,
  ): void => {
    if (!bindings) return;
    const targetExpr = bindings[eventName];
    if (!targetExpr) return;

    // Normalizes target e.g. "$state.selectedService" or "selectedService"
    this.setValue(targetExpr, payload);
  };

  /**
   * Directly sets an output value into the widget node's isolated state.
   */
  setLocalOutput(nodeId: string, outputKey: string, value: unknown): void {
    this.setValue(`$nodeState.${nodeId}.${outputKey}`, value);
  }

  /**
   * Resolves a binding expression against the current snapshot.
   * Kept directly on store for backward compatibility with `ReactiveToolStore.resolveBinding`.
   */
  resolveBinding = (expr?: string): unknown => {
    if (!expr) return undefined;

    // If starts with $state., extract from $state
    if (expr.startsWith("$state.")) {
      return getPathValue(this.snapshot.$state, expr.slice(7));
    }
    // If starts with $vars., extract from $vars
    if (expr.startsWith("$vars.")) {
      return getPathValue(this.snapshot.$vars, expr.slice(6));
    }
    // If starts with $nodeState., extract from $nodeState
    if (expr.startsWith("$nodeState.")) {
      const parts = expr.slice(11).split(".");
      const nodeId = parts[0];
      if (!nodeId) return undefined;
      const node = this.snapshot.$nodeState[nodeId];
      if (!node) return undefined;
      return parts.length > 1 ? getPathValue(node, parts.slice(1).join(".")) : node;
    }
    // If colon syntax: :param_name
    if (expr.startsWith(":")) {
      const key = expr.slice(1);
      const stateVal = getPathValue(this.snapshot.$state, key);
      if (stateVal !== undefined) return stateVal;
      return getPathValue(this.snapshot.$vars, key);
    }
    // Single mustache expression e.g. {{param}} or {{$state.key}}
    const mustacheMatch = expr.match(/^\{\{\s*(.*?)\s*\}\}$/);
    if (mustacheMatch) {
      const inner = mustacheMatch[1]!;
      if (inner.startsWith("$state.")) {
        return getPathValue(this.snapshot.$state, inner.slice(7));
      }
      if (inner.startsWith("$vars.")) {
        return getPathValue(this.snapshot.$vars, inner.slice(6));
      }
      const stateVal = getPathValue(this.snapshot.$state, inner);
      if (stateVal !== undefined) return stateVal;
      return getPathValue(this.snapshot.$vars, inner);
    }
    // Interpolated string containing {{...}}
    if (expr.includes("{{") && expr.includes("}}")) {
      return expr.replace(/\{\{\s*(.*?)\s*\}\}/g, (_, inner) => {
        let val: unknown;
        if (inner.startsWith("$state.")) {
          val = getPathValue(this.snapshot.$state, inner.slice(7));
        } else if (inner.startsWith("$vars.")) {
          val = getPathValue(this.snapshot.$vars, inner.slice(6));
        } else {
          val =
            getPathValue(this.snapshot.$state, inner) ?? getPathValue(this.snapshot.$vars, inner);
        }
        return val !== undefined && val !== null ? String(val) : "";
      });
    }

    // Static string fallback
    return expr;
  };

  /**
   * Resets the store with optional new initial variables and values.
   */
  reset(
    initialVars: Record<string, unknown> = {},
    initialValues: Record<string, unknown> = {},
  ): void {
    this.snapshot = {
      $state: Object.freeze({ ...initialValues }),
      $vars: Object.freeze({ ...initialVars }),
      $nodeState: Object.freeze({}),
      version: this.snapshot.version + 1,
    };
    this.notifyListeners();
  }
}

/**
 * Backward compatibility alias for existing code.
 */
export { ToolStateStore as ReactiveToolStore };
