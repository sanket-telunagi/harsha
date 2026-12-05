import React, { createContext, useContext, useSyncExternalStore } from "react";
import { type UIPluginRegistry, uiPluginRegistry } from "./registry";
import type { ComponentCategory, UIComponentPlugin } from "./types";

const UIPluginRegistryContext = createContext<UIPluginRegistry>(uiPluginRegistry);

export function UIPluginProvider({
  registry = uiPluginRegistry,
  children,
}: {
  registry?: UIPluginRegistry;
  children: React.ReactNode;
}) {
  return (
    <UIPluginRegistryContext.Provider value={registry}>{children}</UIPluginRegistryContext.Provider>
  );
}

export function useUIPlugins(): UIComponentPlugin[] {
  const registry = useContext(UIPluginRegistryContext);
  return useSyncExternalStore(
    (onStoreChange) => registry.subscribe(onStoreChange),
    () => registry.getAll(),
    () => registry.getAll(),
  );
}

export function useUIPlugin(id: string): UIComponentPlugin | undefined {
  const registry = useContext(UIPluginRegistryContext);
  return useSyncExternalStore(
    (onStoreChange) => registry.subscribe(onStoreChange),
    () => registry.get(id),
    () => registry.get(id),
  );
}

export function useUIPluginsByCategory(category: ComponentCategory): UIComponentPlugin[] {
  const plugins = useUIPlugins();
  return React.useMemo(() => plugins.filter((p) => p.category === category), [plugins, category]);
}

export interface UIComponentOutletProps<TProps = any> {
  pluginId: string;
  props?: TProps;
  fallback?: React.ReactNode;
}

/** Dynamic Component Resolver: Renders a component plugin by its unique ID */
export function UIComponentOutlet<TProps = any>({
  pluginId,
  props,
  fallback,
}: UIComponentOutletProps<TProps>) {
  const plugin = useUIPlugin(pluginId);

  if (!plugin) {
    if (fallback !== undefined) {
      return <>{fallback}</>;
    }
    return (
      <div className="rounded-control border border-line-error/40 bg-line-error/10 p-12 text-caption text-line-error">
        Component plugin <code>{pluginId}</code> not found in registry.
      </div>
    );
  }

  const Component = plugin.component;
  return <Component {...(props as any)} />;
}
