import type React from "react";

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
  /** Unique namespaced identifier, e.g. "ui.button", "ui.card", "specialized.time-converter" */
  id: string;
  /** Human-readable title */
  name: string;
  /** Functional category */
  category: ComponentCategory;
  /** Concise description of capabilities */
  description: string;
  /** Semantic version string */
  version: string;
  /** Lucide icon identifier */
  icon?: string;
  /** Primary React component */
  component: React.ComponentType<TProps>;
  /** Optional compound subcomponents (e.g. Card.Header, Card.Content) */
  subcomponents?: Record<string, React.ComponentType<any>>;
  /** Configurable property schema for visual canvas/property inspector */
  schema?: {
    properties: Record<string, PropertyDefinition>;
    defaultProps?: Partial<TProps>;
  };
  /** Interactive examples rendered in the Component Showcase / Catalog */
  examples: ComponentExample[];
  /** Search and indexing tags */
  tags?: string[];
  /** Markdown documentation or usage hints */
  documentation?: string;
}
