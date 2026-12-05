import { beforeEach, describe, expect, it } from "bun:test";
import {
  DEFAULT_EDITOR_PREFERENCES,
  getStoredEditorPreferences,
  saveEditorPreferences,
} from "../src/lib/editor-settings";

// In-memory localStorage mock for node/bun test environment
class LocalStorageMock {
  private store: Record<string, string> = {};

  clear() {
    this.store = {};
  }

  getItem(key: string): string | null {
    return this.store[key] ?? null;
  }

  setItem(key: string, value: string): void {
    this.store[key] = String(value);
  }

  removeItem(key: string): void {
    delete this.store[key];
  }
}

const mockStorage = new LocalStorageMock();
(globalThis as unknown as { localStorage: LocalStorageMock }).localStorage = mockStorage;
if (typeof window === "undefined") {
  (
    globalThis as unknown as {
      window: { dispatchEvent: () => boolean; localStorage: LocalStorageMock };
    }
  ).window = {
    dispatchEvent: () => true,
    localStorage: mockStorage,
  };
} else {
  (window as unknown as { localStorage: LocalStorageMock }).localStorage = mockStorage;
}

describe("editor-settings", () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it("returns default preferences when nothing stored", () => {
    const prefs = getStoredEditorPreferences();
    expect(prefs).toEqual(DEFAULT_EDITOR_PREFERENCES);
    expect(prefs.wordWrap).toBe(true);
    expect(prefs.lineNumbers).toBe(true);
    expect(prefs.minimap).toBe(false);
    expect(prefs.tabSize).toBe(2);
  });

  it("persists updated preferences to localStorage", () => {
    saveEditorPreferences({
      wordWrap: false,
      lineNumbers: false,
      minimap: true,
      formatOnPaste: false,
      tabSize: 4,
    });

    const stored = getStoredEditorPreferences();
    expect(stored.wordWrap).toBe(false);
    expect(stored.lineNumbers).toBe(false);
    expect(stored.minimap).toBe(true);
    expect(stored.formatOnPaste).toBe(false);
    expect(stored.tabSize).toBe(4);
  });

  it("handles corrupted or partial localStorage json gracefully", () => {
    mockStorage.setItem("app-editor-settings-v1", "{ invalid json");
    const fallback = getStoredEditorPreferences();
    expect(fallback).toEqual(DEFAULT_EDITOR_PREFERENCES);
  });
});
