import { useEffect, useState } from "react";

export interface EditorPreferences {
  wordWrap: boolean;
  lineNumbers: boolean;
  minimap: boolean;
  formatOnPaste: boolean;
  tabSize: 2 | 4;
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  wordWrap: true,
  lineNumbers: true,
  minimap: false,
  formatOnPaste: true,
  tabSize: 2,
};

const STORAGE_KEY = "app-editor-settings-v1";
const CHANGE_EVENT = "app-editor-settings-change";

export function getStoredEditorPreferences(): EditorPreferences {
  if (typeof window === "undefined" && typeof localStorage === "undefined")
    return DEFAULT_EDITOR_PREFERENCES;
  try {
    const storage =
      typeof localStorage !== "undefined"
        ? localStorage
        : typeof window !== "undefined"
          ? window.localStorage
          : undefined;
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EDITOR_PREFERENCES;
    const parsed = JSON.parse(raw);
    return {
      wordWrap:
        typeof parsed.wordWrap === "boolean"
          ? parsed.wordWrap
          : DEFAULT_EDITOR_PREFERENCES.wordWrap,
      lineNumbers:
        typeof parsed.lineNumbers === "boolean"
          ? parsed.lineNumbers
          : DEFAULT_EDITOR_PREFERENCES.lineNumbers,
      minimap:
        typeof parsed.minimap === "boolean" ? parsed.minimap : DEFAULT_EDITOR_PREFERENCES.minimap,
      formatOnPaste:
        typeof parsed.formatOnPaste === "boolean"
          ? parsed.formatOnPaste
          : DEFAULT_EDITOR_PREFERENCES.formatOnPaste,
      tabSize: parsed.tabSize === 4 ? 4 : DEFAULT_EDITOR_PREFERENCES.tabSize,
    };
  } catch {
    return DEFAULT_EDITOR_PREFERENCES;
  }
}

export function saveEditorPreferences(preferences: EditorPreferences): void {
  try {
    const storage =
      typeof localStorage !== "undefined"
        ? localStorage
        : typeof window !== "undefined"
          ? window.localStorage
          : undefined;
    storage?.setItem(STORAGE_KEY, JSON.stringify(preferences));
    if (
      typeof window !== "undefined" &&
      typeof CustomEvent !== "undefined" &&
      typeof window.dispatchEvent === "function"
    ) {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: preferences }));
    }
  } catch {
    // ignore
  }
}

export function useEditorPreferences() {
  const [preferences, setPreferences] = useState<EditorPreferences>(getStoredEditorPreferences);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<EditorPreferences>).detail;
      if (detail) {
        setPreferences(detail);
      }
    };
    window.addEventListener(CHANGE_EVENT, handler);
    return () => window.removeEventListener(CHANGE_EVENT, handler);
  }, []);

  const updatePreferences = (partial: Partial<EditorPreferences>) => {
    const next = { ...preferences, ...partial };
    setPreferences(next);
    saveEditorPreferences(next);
  };

  const resetPreferences = () => {
    setPreferences(DEFAULT_EDITOR_PREFERENCES);
    saveEditorPreferences(DEFAULT_EDITOR_PREFERENCES);
  };

  return {
    preferences,
    updatePreferences,
    resetPreferences,
  };
}
