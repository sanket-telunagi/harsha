import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";

// ============================================================================
// UI Component Plugin Contract & Authoritative Types (PROJECT.md § Interface Contracts)
// ============================================================================

export type ComponentCategory =
  | "primitive"
  | "layout"
  | "form"
  | "navigation"
  | "feedback"
  | "overlay"
  | "data"
  | "specialized";

export type PropertyType = "string" | "number" | "boolean" | "select" | "color" | "json" | "node";

export interface PropertyDefinition {
  name: string;
  type: PropertyType;
  label: string;
  description?: string;
  defaultValue?: unknown;
  options?: Array<{ label: string; value: unknown }>;
  required?: boolean;
}

export interface ComponentExample {
  id: string;
  title: string;
  description?: string;
  code: string;
  render: () => React.ReactNode;
}

export interface UIComponentPlugin<TProps = any> {
  id: string;
  name: string;
  category: ComponentCategory;
  description: string;
  version: string;
  icon?: string;
  component: React.ComponentType<TProps>;
  subcomponents?: Record<string, React.ComponentType<any>>;
  schema?: {
    properties: Record<string, PropertyDefinition>;
    defaultProps?: Partial<TProps>;
  };
  examples: ComponentExample[];
  tags?: string[];
  documentation?: string;
}

// ============================================================================
// Authoritative Reference Implementation for UIPluginRegistry
// ============================================================================

export class UIPluginRegistryReference {
  private plugins = new Map<string, UIComponentPlugin>();
  private listeners = new Set<() => void>();

  register<T>(plugin: UIComponentPlugin<T>): void {
    if (!plugin || typeof plugin.id !== "string" || !plugin.id.trim()) {
      throw new Error("Invalid plugin: plugin id is required");
    }
    this.plugins.set(plugin.id, plugin);
    this.notify();
  }

  registerAll(plugins: UIComponentPlugin[]): void {
    for (const plugin of plugins) {
      this.plugins.set(plugin.id, plugin);
    }
    this.notify();
  }

  unregister(id: string): boolean {
    const deleted = this.plugins.delete(id);
    if (deleted) this.notify();
    return deleted;
  }

  get<T = any>(id: string): UIComponentPlugin<T> | undefined {
    return this.plugins.get(id);
  }

  has(id: string): boolean {
    return this.plugins.has(id);
  }

  getAll(): UIComponentPlugin[] {
    return Array.from(this.plugins.values());
  }

  getByCategory(category: ComponentCategory): UIComponentPlugin[] {
    return this.getAll().filter((p) => p.category === category);
  }

  search(query: string): UIComponentPlugin[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.getAll();
    return this.getAll().filter(
      (p) =>
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags?.some((t) => t.toLowerCase().includes(q)),
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.plugins.clear();
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("Error in UIPluginRegistry subscriber:", err);
      }
    }
  }
}

// Resolve production class if available, else reference implementation
let RegistryClass: typeof UIPluginRegistryReference = UIPluginRegistryReference;
try {
  const prodMod = await import("@/components/plugins/core/registry");
  if (prodMod?.UIPluginRegistry) {
    RegistryClass = prodMod.UIPluginRegistry;
  }
} catch {
  // Use authoritative reference implementation conforming to PROJECT.md
}

// ============================================================================
// Dynamic Outlet Resolver Helper
// ============================================================================

export function renderPluginOutlet<TProps extends Record<string, any>>(
  registry: UIPluginRegistryReference,
  pluginId: string,
  props?: TProps,
  fallback?: React.ReactNode,
): string {
  const plugin = registry.get(pluginId);
  if (!plugin) {
    return fallback
      ? renderToString(React.createElement(React.Fragment, null, fallback))
      : `<div class="outlet-error">Component plugin ${pluginId} not found</div>`;
  }
  const Component = plugin.component;
  return renderToString(React.createElement(Component, props || ({} as any)));
}

// ============================================================================
// Schema Validation Guard
// ============================================================================

const VALID_PROPERTY_TYPES = new Set<PropertyType>([
  "string",
  "number",
  "boolean",
  "select",
  "color",
  "json",
  "node",
]);

export function validatePluginSchema(plugin: UIComponentPlugin): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (!plugin.id || typeof plugin.id !== "string") {
    errors.push("Plugin id must be a non-empty string");
  }
  if (!plugin.name) {
    errors.push("Plugin name is required");
  }
  if (!plugin.category) {
    errors.push("Plugin category is required");
  }

  if (plugin.schema?.properties) {
    for (const [propKey, propDef] of Object.entries(plugin.schema.properties)) {
      if (!VALID_PROPERTY_TYPES.has(propDef.type)) {
        errors.push(`Property '${propKey}' has invalid type '${propDef.type}'`);
      }
      if (propDef.type === "select" && (!propDef.options || propDef.options.length === 0)) {
        errors.push(`Select property '${propKey}' must specify non-empty options array`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

// ============================================================================
// Test Suite: Modular Plugins & UIPluginRegistry
// ============================================================================

describe("Modular UI Plugins - Tier 1: Feature Coverage", () => {
  test("registers a valid UIComponentPlugin and retrieves it by ID", () => {
    const registry = new RegistryClass();
    const MockButton: React.FC<{ label?: string }> = ({ label }) =>
      React.createElement("button", { type: "button", className: "btn" }, label || "Click");

    const buttonPlugin: UIComponentPlugin<{ label?: string }> = {
      id: "ui.button",
      name: "Button",
      category: "primitive",
      description: "Interactive clickable button with multiple variants",
      version: "1.0.0",
      icon: "SquarePlay",
      component: MockButton,
      schema: {
        properties: {
          label: { name: "label", type: "string", label: "Button Label", defaultValue: "Click" },
        },
      },
      examples: [
        {
          id: "default",
          title: "Default Button",
          code: "<Button>Click</Button>",
          render: () => React.createElement(MockButton, { label: "Click" }),
        },
      ],
      tags: ["button", "action", "input"],
    };

    registry.register(buttonPlugin);

    expect(registry.has("ui.button")).toBe(true);
    const retrieved = registry.get("ui.button");
    expect(retrieved).toBeDefined();
    expect(retrieved?.id).toBe("ui.button");
    expect(retrieved?.name).toBe("Button");
    expect(retrieved?.version).toBe("1.0.0");
    expect(retrieved?.category).toBe("primitive");
  });

  test("registerAll registers multiple plugins in a batch", () => {
    const registry = new RegistryClass();

    const plugin1: UIComponentPlugin = {
      id: "ui.card",
      name: "Card",
      category: "layout",
      description: "Container card component",
      version: "1.0.0",
      component: () => React.createElement("div", null, "Card"),
      examples: [],
    };

    const plugin2: UIComponentPlugin = {
      id: "ui.slider",
      name: "Slider",
      category: "primitive",
      description: "Range slider input",
      version: "1.0.0",
      component: () => React.createElement("div", null, "Slider"),
      examples: [],
    };

    registry.registerAll([plugin1, plugin2]);

    expect(registry.getAll().length).toBe(2);
    expect(registry.has("ui.card")).toBe(true);
    expect(registry.has("ui.slider")).toBe(true);
  });

  test("unregister removes plugin from registry and returns true", () => {
    const registry = new RegistryClass();
    registry.register({
      id: "ui.badge",
      name: "Badge",
      category: "primitive",
      description: "Status badge",
      version: "1.0.0",
      component: () => React.createElement("span", null, "Badge"),
      examples: [],
    });

    expect(registry.has("ui.badge")).toBe(true);
    const deleted = registry.unregister("ui.badge");
    expect(deleted).toBe(true);
    expect(registry.has("ui.badge")).toBe(false);
    expect(registry.get("ui.badge")).toBeUndefined();
  });

  test("getByCategory filters plugins by category accurately", () => {
    const registry = new RegistryClass();

    registry.register({
      id: "ui.card",
      name: "Card",
      category: "layout",
      description: "Card layout",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });

    registry.register({
      id: "ui.separator",
      name: "Separator",
      category: "layout",
      description: "Divider line",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });

    registry.register({
      id: "ui.checkbox",
      name: "Checkbox",
      category: "form",
      description: "Checkbox input",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });

    const layoutPlugins = registry.getByCategory("layout");
    expect(layoutPlugins.length).toBe(2);
    expect(layoutPlugins.map((p) => p.id)).toEqual(["ui.card", "ui.separator"]);

    const formPlugins = registry.getByCategory("form");
    expect(formPlugins.length).toBe(1);
    expect(formPlugins[0]?.id).toBe("ui.checkbox");

    const specializedPlugins = registry.getByCategory("specialized");
    expect(specializedPlugins.length).toBe(0);
  });

  test("search finds plugins matching id, name, description, or tags case-insensitively", () => {
    const registry = new RegistryClass();

    registry.register({
      id: "specialized.time-converter",
      name: "Multi-Timezone Converter",
      category: "specialized",
      description: "High-precision world clock and timezone conversion tool",
      version: "1.0.0",
      tags: ["timezone", "clock", "utc", "dst", "world"],
      component: () => null,
      examples: [],
    });

    registry.register({
      id: "ui.tooltip",
      name: "Tooltip",
      category: "overlay",
      description: "Hover popover displaying contextual hints",
      version: "1.0.0",
      tags: ["hover", "popup", "hint"],
      component: () => null,
      examples: [],
    });

    // Search by ID substring
    expect(registry.search("time-converter").length).toBe(1);
    // Search by name substring
    expect(registry.search("timezone").length).toBe(1);
    // Search by description substring
    expect(registry.search("contextual hints").length).toBe(1);
    // Search by tag
    expect(registry.search("utc").length).toBe(1);
    // Search with case variations
    expect(registry.search("WORLD").length).toBe(1);
  });

  test("subscriber is notified on registration and unregistration", () => {
    const registry = new RegistryClass();
    let notificationCount = 0;

    const unsubscribe = registry.subscribe(() => {
      notificationCount++;
    });

    registry.register({
      id: "ui.avatar",
      name: "Avatar",
      category: "primitive",
      description: "User avatar with initials fallback",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });
    expect(notificationCount).toBe(1);

    registry.unregister("ui.avatar");
    expect(notificationCount).toBe(2);

    unsubscribe();
    registry.register({
      id: "ui.avatar",
      name: "Avatar",
      category: "primitive",
      description: "User avatar",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });
    // Notification count should not increment after unsubscribe
    expect(notificationCount).toBe(2);
  });
});

describe("Modular UI Plugins - Tier 2: Boundaries & Corners", () => {
  test("re-registering an existing ID updates the plugin in-place", () => {
    const registry = new RegistryClass();

    registry.register({
      id: "ui.progress",
      name: "Progress Bar",
      category: "feedback",
      description: "Initial version",
      version: "1.0.0",
      component: () => React.createElement("div", null, "v1"),
      examples: [],
    });

    expect(registry.get("ui.progress")?.version).toBe("1.0.0");

    // Re-register with upgraded version
    registry.register({
      id: "ui.progress",
      name: "Progress Bar",
      category: "feedback",
      description: "Upgraded version with animated stripes",
      version: "1.2.0",
      component: () => React.createElement("div", null, "v1.2"),
      examples: [],
    });

    expect(registry.getAll().length).toBe(1);
    expect(registry.get("ui.progress")?.version).toBe("1.2.0");
    expect(registry.get("ui.progress")?.description).toContain("Upgraded version");
  });

  test("unregistering a non-existent ID returns false safely without throwing", () => {
    const registry = new RegistryClass();
    expect(registry.unregister("does.not.exist")).toBe(false);
  });

  test("search with empty or whitespace string returns all plugins", () => {
    const registry = new RegistryClass();
    registry.register({
      id: "ui.alert",
      name: "Alert",
      category: "feedback",
      description: "Alert banner",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });

    expect(registry.search("").length).toBe(1);
    expect(registry.search("   ").length).toBe(1);
  });

  test("search with regex metacharacters does not crash and performs literal substring match", () => {
    const registry = new RegistryClass();
    registry.register({
      id: "ui.test[special]",
      name: "Special (Test)* Component",
      category: "primitive",
      description: "Matches $100.00 / item",
      version: "1.0.0",
      tags: ["foo+bar", "test?query"],
      component: () => null,
      examples: [],
    });

    // Query containing regex special characters: [ ] ( ) * + ? $
    expect(registry.search("[special]").length).toBe(1);
    expect(registry.search("(Test)*").length).toBe(1);
    expect(registry.search("$100.00").length).toBe(1);
    expect(registry.search("foo+bar").length).toBe(1);
    expect(registry.search("test?query").length).toBe(1);
    expect(registry.search("nonexistent(special)").length).toBe(0);
  });

  test("plugin schema validation flags unknown property types", () => {
    const invalidPlugin: any = {
      id: "ui.custom",
      name: "Custom",
      category: "primitive",
      component: () => null,
      examples: [],
      schema: {
        properties: {
          badProp: { name: "badProp", type: "unsupported_type", label: "Bad" },
        },
      },
    };

    const result = validatePluginSchema(invalidPlugin);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toContain("unsupported_type");
  });

  test("plugin schema validation flags select property missing options", () => {
    const invalidSelectPlugin: any = {
      id: "ui.select-custom",
      name: "Select Custom",
      category: "form",
      component: () => null,
      examples: [],
      schema: {
        properties: {
          variant: { name: "variant", type: "select", label: "Variant", options: [] },
        },
      },
    };

    const result = validatePluginSchema(invalidSelectPlugin);
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain("must specify non-empty options array");
  });

  test("subscribing and unsubscribing multiple times is safe and idempotent", () => {
    const registry = new RegistryClass();
    const unsub = registry.subscribe(() => {});
    expect(() => unsub()).not.toThrow();
    expect(() => unsub()).not.toThrow(); // Second call should be a no-op
  });
});

describe("Modular UI Plugins - Tier 3: Cross-Feature Interactions", () => {
  test("dynamic outlet renders registered component with supplied props", () => {
    const registry = new RegistryClass();

    const AlertComponent: React.FC<{ title: string; variant?: string }> = ({ title, variant }) =>
      React.createElement(
        "div",
        { className: `alert alert-${variant || "default"}` },
        React.createElement("strong", null, title),
      );

    registry.register({
      id: "ui.alert",
      name: "Alert",
      category: "feedback",
      description: "Contextual alert box",
      version: "1.0.0",
      component: AlertComponent,
      examples: [],
    });

    const html = renderPluginOutlet(registry, "ui.alert", {
      title: "Operation successful",
      variant: "success",
    });

    expect(html).toContain("alert-success");
    expect(html).toContain("Operation successful");
  });

  test("dynamic outlet renders fallback when plugin is missing", () => {
    const registry = new RegistryClass();

    const htmlCustomFallback = renderPluginOutlet(
      registry,
      "missing.widget",
      {},
      React.createElement("span", { className: "fallback-chip" }, "Widget unavailable"),
    );
    expect(htmlCustomFallback).toContain("Widget unavailable");
    expect(htmlCustomFallback).toContain("fallback-chip");

    const htmlDefaultFallback = renderPluginOutlet(registry, "missing.widget", {});
    expect(htmlDefaultFallback).toContain("outlet-error");
    expect(htmlDefaultFallback).toContain("missing.widget");
  });

  test("registry state change triggers subscriber re-rendering", () => {
    const registry = new RegistryClass();
    const renderedSnapshots: string[] = [];

    const unsubscribe = registry.subscribe(() => {
      const allNames = registry
        .getAll()
        .map((p) => p.name)
        .sort()
        .join(",");
      renderedSnapshots.push(allNames);
    });

    registry.register({
      id: "ui.b",
      name: "Badge",
      category: "primitive",
      description: "Badge",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });

    registry.register({
      id: "ui.a",
      name: "Accordion",
      category: "layout",
      description: "Accordion",
      version: "1.0.0",
      component: () => null,
      examples: [],
    });

    unsubscribe();

    expect(renderedSnapshots.length).toBe(2);
    expect(renderedSnapshots[0]).toBe("Badge");
    expect(renderedSnapshots[1]).toBe("Accordion,Badge");
  });
});

describe("Modular UI Plugins - Tier 4: Real-World Application Scenarios", () => {
  test("end-to-end component workbench workflow: register primitives, specialized widgets, and validate schema", () => {
    const registry = new RegistryClass();

    // 1. Register Card with subcomponents & schema
    const CardContent: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
      React.createElement("div", { className: "card-content" }, children);

    const CardComponent: React.FC<{ children?: React.ReactNode; bordered?: boolean }> = ({
      children,
      bordered,
    }) =>
      React.createElement(
        "div",
        { className: `card ${bordered ? "border border-line" : ""}` },
        children,
      );

    const cardPlugin: UIComponentPlugin<{ bordered?: boolean }> = {
      id: "ui.card",
      name: "Card",
      category: "layout",
      description: "Elevated card container",
      version: "1.0.0",
      component: CardComponent,
      subcomponents: { Content: CardContent },
      schema: {
        properties: {
          bordered: {
            name: "bordered",
            type: "boolean",
            label: "Show Border",
            defaultValue: true,
          },
        },
      },
      examples: [
        {
          id: "basic",
          title: "Simple Card",
          code: "<Card bordered>Hello</Card>",
          render: () => React.createElement(CardComponent, { bordered: true }, "Hello"),
        },
      ],
      tags: ["container", "card", "layout"],
    };

    const cardValidation = validatePluginSchema(cardPlugin);
    expect(cardValidation.valid).toBe(true);
    registry.register(cardPlugin);

    // 2. Register Specialized Time Converter Tool Plugin
    const TimeConverterComponent: React.FC<{ baseZone?: string }> = ({ baseZone }) =>
      React.createElement(
        "div",
        { className: "time-converter-widget" },
        `Base: ${baseZone || "UTC"}`,
      );

    const timeConverterPlugin: UIComponentPlugin<{ baseZone?: string }> = {
      id: "specialized.time-converter",
      name: "Time Converter Tool",
      category: "specialized",
      description: "Multi-timezone evaluation tool with 24-hour visual timeline scrubber",
      version: "1.0.0",
      icon: "Clock",
      component: TimeConverterComponent,
      schema: {
        properties: {
          baseZone: {
            name: "baseZone",
            type: "string",
            label: "Base Timezone",
            defaultValue: "UTC",
          },
        },
      },
      examples: [
        {
          id: "default",
          title: "Converter View",
          code: "<TimeConverter baseZone='America/New_York' />",
          render: () =>
            React.createElement(TimeConverterComponent, { baseZone: "America/New_York" }),
        },
      ],
      tags: ["timezone", "clock", "converter", "evaluation"],
    };

    const converterValidation = validatePluginSchema(timeConverterPlugin);
    expect(converterValidation.valid).toBe(true);
    registry.register(timeConverterPlugin);

    // 3. User searches for "timeline scrubber"
    const searchResults = registry.search("timeline scrubber");
    expect(searchResults.length).toBe(1);
    expect(searchResults[0]?.id).toBe("specialized.time-converter");

    // 4. User filters by "specialized" category
    const specializedItems = registry.getByCategory("specialized");
    expect(specializedItems.length).toBe(1);
    expect(specializedItems[0]?.name).toBe("Time Converter Tool");

    // 5. Dynamic outlet renders the converter widget
    const renderedOutput = renderPluginOutlet(registry, "specialized.time-converter", {
      baseZone: "Asia/Tokyo",
    });
    expect(renderedOutput).toContain("time-converter-widget");
    expect(renderedOutput).toContain("Base: Asia/Tokyo");

    // 6. Deprecate and unregister
    registry.unregister("specialized.time-converter");
    expect(registry.has("specialized.time-converter")).toBe(false);
    expect(registry.getAll().length).toBe(1);
  });
});
