/**
 * React Context Provider & Hooks for Scoped Reactive State & Parameter Binding.
 *
 * Utilizes React 19's `useSyncExternalStore` for tearing-free, flicker-free
 * state subscription across nested widget hierarchies.
 */

import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { resolveWidgetInputs } from "./binding-resolver";
import { type StateSnapshot, ToolStateStore } from "./tool-state-store";

export interface ToolStateProviderProps {
  /** Optional pre-instantiated store */
  store?: ToolStateStore;
  /** Initial tool-level configuration variables ($vars) */
  initialVars?: Record<string, unknown>;
  /** Initial tool-level dynamic values ($state) */
  initialValues?: Record<string, unknown>;
  /** Initial per-widget node isolated state ($nodeState) */
  initialNodeState?: Record<string, Record<string, unknown>>;
  /** Child component tree (typically <WidgetOutlet />) */
  children: React.ReactNode;
}

export const ToolStateContext = createContext<ToolStateStore | null>(null);

/**
 * Context Provider wrapping custom tool layouts and widgets.
 */
export function ToolStateProvider({
  store,
  initialVars,
  initialValues,
  initialNodeState,
  children,
}: ToolStateProviderProps) {
  // If store is not provided, create and retain one across re-renders
  const fallbackStoreRef = useRef<ToolStateStore | null>(null);
  if (!store && !fallbackStoreRef.current) {
    fallbackStoreRef.current = new ToolStateStore({
      initialVars,
      initialValues,
      initialNodeState,
    });
  }

  const activeStore = store ?? fallbackStoreRef.current!;

  return <ToolStateContext.Provider value={activeStore}>{children}</ToolStateContext.Provider>;
}

/**
 * Retrieves the raw ToolStateStore instance from context.
 * Throws a descriptive error if used outside a ToolStateProvider.
 */
export function useToolState(): ToolStateStore {
  const store = useContext(ToolStateContext);
  if (!store) {
    throw new Error("useToolState must be used within a ToolStateProvider");
  }
  return store;
}

/**
 * Retrieves the raw ToolStateStore instance from context if available, or null if outside a provider.
 */
export function useToolStateStoreOptional(): ToolStateStore | null {
  return useContext(ToolStateContext);
}

/**
 * Subscribes to the entire store snapshot using React 19 `useSyncExternalStore`.
 */
export function useToolSnapshot(): StateSnapshot {
  const store = useToolState();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * Reactive selector hook subscribing to a specific parameter or path.
 * Only triggers re-render when the resolved value changes.
 */
export function useToolValue<T = unknown>(path: string): T {
  const store = useToolState();
  const getSelectedValue = useCallback(() => store.getValue(path) as T, [store, path]);

  return useSyncExternalStore(store.subscribe, getSelectedValue, getSelectedValue);
}

/**
 * Returns a stable setter callback for modifying tool state variables.
 */
export function useSetToolValue(): (path: string, value: unknown) => void {
  const store = useToolState();
  return useCallback(
    (path: string, value: unknown) => {
      store.setValue(path, value);
    },
    [store],
  );
}

/**
 * Returns a stable batch update callback for atomically applying multiple state changes.
 */
export function useBatchUpdate(): (updates: Record<string, unknown>) => void {
  const store = useToolState();
  return useCallback(
    (updates: Record<string, unknown>) => {
      store.batchUpdate(updates);
    },
    [store],
  );
}

/**
 * Reactive hook resolving dynamic inputs for a widget node against the state store.
 * Merges resolved bindings onto default widget config.
 */
export function useWidgetBinding(
  nodeId: string,
  inputBindings: Record<string, string> = {},
  config: Record<string, unknown> = {},
): Record<string, unknown> {
  const snapshot = useToolSnapshot();

  return useMemo(() => {
    return resolveWidgetInputs(config, inputBindings, snapshot);
  }, [config, inputBindings, snapshot]);
}

/**
 * Returns a stable dispatcher callback for emitting widget output events
 * to mapped state variables according to outputBindings.
 */
export function useEmitOutput(
  outputBindings?: Record<string, string>,
): (eventName: string, payload: unknown) => void {
  const store = useToolState();
  return useCallback(
    (eventName: string, payload: unknown) => {
      store.emitOutput(outputBindings, eventName, payload);
    },
    [store, outputBindings],
  );
}

/**
 * Hook to access and update isolated private state for a specific widget node.
 */
export function useNodeState(
  nodeId: string,
): [Record<string, unknown> | undefined, (values: Record<string, unknown>) => void] {
  const store = useToolState();
  const snapshot = useToolSnapshot();
  const nodeState = snapshot.$nodeState[nodeId];

  const setNode = useCallback(
    (values: Record<string, unknown>) => {
      store.setNodeState(nodeId, values);
    },
    [store, nodeId],
  );

  return [nodeState, setNode];
}
