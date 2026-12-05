import type { ComponentCategory, UIComponentPlugin } from "./types";

export class UIPluginRegistry {
  private plugins = new Map<string, UIComponentPlugin>();
  private listeners = new Set<() => void>();

  /** Register a single component plugin */
  register<T>(plugin: UIComponentPlugin<T>): void {
    if (this.plugins.has(plugin.id)) {
      console.warn(`[UIPluginRegistry] Overwriting existing plugin registration: ${plugin.id}`);
    }
    this.plugins.set(plugin.id, plugin as unknown as UIComponentPlugin);
    this.notify();
  }

  /** Bulk registration */
  registerAll(plugins: UIComponentPlugin[]): void {
    for (const plugin of plugins) {
      this.plugins.set(plugin.id, plugin);
    }
    this.notify();
  }

  /** Unregister plugin */
  unregister(id: string): boolean {
    const deleted = this.plugins.delete(id);
    if (deleted) this.notify();
    return deleted;
  }

  /** Retrieve a plugin by ID */
  get<T = any>(id: string): UIComponentPlugin<T> | undefined {
    return this.plugins.get(id) as UIComponentPlugin<T> | undefined;
  }

  /** Check if a plugin exists */
  has(id: string): boolean {
    return this.plugins.has(id);
  }

  /** Return all registered plugins */
  getAll(): UIComponentPlugin[] {
    return Array.from(this.plugins.values());
  }

  /** Filter by category */
  getByCategory(category: ComponentCategory): UIComponentPlugin[] {
    return this.getAll().filter((p) => p.category === category);
  }

  /** Keyword search across id, name, description, and tags */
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

  /** Clear all registered plugins (primarily for tests) */
  clear(): void {
    this.plugins.clear();
    this.notify();
  }

  /** Subscribe to registry changes */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/** Global singleton instance */
export const uiPluginRegistry = new UIPluginRegistry();
