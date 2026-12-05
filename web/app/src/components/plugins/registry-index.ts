import { uiPluginRegistry } from "./core/registry";
import type { ComponentCategory, UIComponentPlugin } from "./core/types";
import { feedbackPlugins } from "./definitions/feedback.plugins";
import { layoutPlugins } from "./definitions/layout.plugins";
import { overlayPlugins } from "./definitions/overlay.plugins";
import { primitivePlugins } from "./definitions/primitives.plugins";

export * from "./core";
export * from "./definitions/feedback.plugins";
export * from "./definitions/layout.plugins";
export * from "./definitions/overlay.plugins";
export * from "./definitions/primitives.plugins";

/** Complete inventory of all built-in UI component plugins */
export const ALL_UI_PLUGINS: UIComponentPlugin[] = [
  ...primitivePlugins,
  ...layoutPlugins,
  ...feedbackPlugins,
  ...overlayPlugins,
];

/** Auto-register all built-in UI component plugins into the global singleton registry */
export function registerAllUIPlugins(): void {
  for (const plugin of ALL_UI_PLUGINS) {
    if (!uiPluginRegistry.has(plugin.id)) {
      uiPluginRegistry.register(plugin);
    }
  }
}

// Immediate registration on module import
registerAllUIPlugins();

export { uiPluginRegistry };
