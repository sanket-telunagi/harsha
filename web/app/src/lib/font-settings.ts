import { useEffect, useState } from "react";

export interface FontOption {
  id: string;
  name: string;
  family: string;
  category: "mono" | "sans";
  description: string;
  badge?: string;
}

export const MONO_FONTS: FontOption[] = [
  {
    id: "jetbrains-mono",
    name: "JetBrains Mono",
    family:
      '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    category: "mono",
    description: "Designed for developers — exceptional readability and character distinction",
  },
  {
    id: "google-sans-code",
    name: "Google Sans Code",
    family:
      '"Google Sans Code", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    category: "mono",
    description:
      "Google's geometric monospaced typeface crafted for code readability and terminals",
    badge: "Google",
  },
  {
    id: "atlassian-mono",
    name: "Atlassian Mono",
    family:
      '"Atlassian Mono", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    category: "mono",
    description: "Atlassian's developer monospace engineered for Jira, Confluence, and code blocks",
    badge: "Atlassian",
  },
  {
    id: "sf-mono",
    name: "SF Mono",
    family:
      '"SF Mono", SFMono-Regular, ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    category: "mono",
    description: "Apple's monospaced font engineered for Xcode, Terminal, and Swift Playgrounds",
    badge: "Apple",
  },
  {
    id: "menlo",
    name: "Menlo",
    family: 'Menlo, Monaco, "SF Mono", Consolas, "Courier New", monospace',
    category: "mono",
    description:
      "Apple's classic macOS monospace font standard (Snow Leopard through macOS Sierra)",
    badge: "Apple",
  },
  {
    id: "monaco",
    name: "Monaco",
    family: 'Monaco, Menlo, "SF Mono", Consolas, "Courier New", monospace',
    category: "mono",
    description: "Iconic Apple Macintosh monospace typeface designed by Susan Kare & Kris Holmes",
    badge: "Apple",
  },
  {
    id: "geist-mono",
    name: "Geist Mono",
    family: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
    category: "mono",
    description: "Modern geometric monospaced typeface by Vercel",
  },
  {
    id: "fira-code",
    name: "Fira Code",
    family:
      '"Fira Code", "Fira Code Variable", "Fira Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    category: "mono",
    description: "Renowned monospaced font with programming ligatures",
    badge: "Google Fonts",
  },
  {
    id: "cascadia-code",
    name: "Cascadia Code",
    family: '"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace',
    category: "mono",
    description: "Microsoft's modern command-line and code editor font",
  },
  {
    id: "source-code-pro",
    name: "Source Code Pro",
    family: '"Source Code Pro", "Source Code", ui-monospace, monospace',
    category: "mono",
    description: "Adobe's open-source monospaced typeface for coding environments",
  },
  {
    id: "consolas",
    name: "Consolas",
    family: 'Consolas, Monaco, "Courier New", monospace',
    category: "mono",
    description: "Classic Windows and Visual Studio monospace font",
  },
  {
    id: "system-mono",
    name: "System Monospace",
    family: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    category: "mono",
    description: "Native operating system default monospace font",
  },
];

export const SANS_FONTS: FontOption[] = [
  {
    id: "geist-sans",
    name: "Geist Sans",
    family: '"Geist Variable", "Geist Sans", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
    description: "Clean modern geometric typeface",
  },
  {
    id: "sf-pro",
    name: "SF Pro",
    family:
      '"SF Pro", "SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Helvetica, Arial, sans-serif',
    category: "sans",
    description: "Apple's flagship San Francisco system typography for macOS, iOS, and visionOS",
    badge: "Apple",
  },
  {
    id: "sf-pro-rounded",
    name: "SF Pro Rounded",
    family:
      '"SF Pro Rounded", ui-rounded, -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Arial, sans-serif',
    category: "sans",
    description: "Apple's soft rounded variant of SF Pro featured across watchOS and modern iOS",
    badge: "Apple",
  },
  {
    id: "sf-compact",
    name: "SF Compact",
    family:
      '"SF Compact Display", "SF Compact Text", "SF Compact", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
    category: "sans",
    description: "Apple's high-efficiency condensed typeface engineered for compact UI",
    badge: "Apple",
  },
  {
    id: "new-york",
    name: "New York",
    family:
      '"New York", -apple-system-ui-serif, ui-serif, "Iowan Old Style", "Apple Garamond", Charter, Georgia, serif',
    category: "sans",
    description: "Apple's companion serif typeface designed to harmonize with SF Pro",
    badge: "Apple",
  },
  {
    id: "helvetica-neue",
    name: "Helvetica Neue",
    family: '"Helvetica Neue", Helvetica, -apple-system, BlinkMacSystemFont, Arial, sans-serif',
    category: "sans",
    description: "Apple's classic Swiss neo-grotesque system typeface from OS X Yosemite & iOS 7",
    badge: "Apple",
  },
  {
    id: "inter",
    name: "Inter",
    family: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
    description: "Highly legible UI font crafted for screens",
  },
  {
    id: "montserrat",
    name: "Montserrat",
    family:
      '"Montserrat Variable", "Montserrat", "Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
    description:
      "Geometric sans-serif typeface with balanced proportions and crisp display clarity",
    badge: "Google Fonts",
  },
  {
    id: "atlassian-sans",
    name: "Atlassian Sans",
    family:
      '"Atlassian Sans", "Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    category: "sans",
    description:
      "Atlassian's modern interface typeface crafted for clear hierarchy and cross-platform consistency",
    badge: "Atlassian",
  },
  {
    id: "system-sans",
    name: "System UI",
    family:
      'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    category: "sans",
    description: "Native operating system interface typography",
  },
];

export const FONT_SIZES = [10, 11, 12, 13, 14, 15, 16] as const;

/** API workbench editors (scripts, response body) — never larger than 12px. */
export function compactEditorFontSize(editorFontSize: number): number {
  return Math.max(10.5, Math.min(editorFontSize, 12));
}

export interface FontSettings {
  monoFontId: string;
  sansFontId: string;
  editorFontSize: number;
  ligatures: boolean;
}

export const DEFAULT_FONT_SETTINGS: FontSettings = {
  monoFontId: "jetbrains-mono",
  sansFontId: "geist-sans",
  editorFontSize: 11,
  ligatures: true,
};

const STORAGE_KEY = "app-font-settings-v1";
const CHANGE_EVENT = "app-font-settings-change";

export function getStoredFontSettings(): FontSettings {
  if (typeof window === "undefined") return DEFAULT_FONT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_FONT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      monoFontId:
        typeof parsed.monoFontId === "string"
          ? parsed.monoFontId
          : DEFAULT_FONT_SETTINGS.monoFontId,
      sansFontId:
        typeof parsed.sansFontId === "string"
          ? parsed.sansFontId
          : DEFAULT_FONT_SETTINGS.sansFontId,
      editorFontSize:
        typeof parsed.editorFontSize === "number"
          ? parsed.editorFontSize
          : DEFAULT_FONT_SETTINGS.editorFontSize,
      ligatures:
        typeof parsed.ligatures === "boolean" ? parsed.ligatures : DEFAULT_FONT_SETTINGS.ligatures,
    };
  } catch {
    return DEFAULT_FONT_SETTINGS;
  }
}

export function applyFontSettingsToDOM(settings: FontSettings): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const mono = MONO_FONTS.find((f) => f.id === settings.monoFontId) ?? MONO_FONTS[0]!;
  const sans = SANS_FONTS.find((f) => f.id === settings.sansFontId) ?? SANS_FONTS[0]!;

  root.style.setProperty("--user-font-mono", mono.family);
  root.style.setProperty("--user-font-sans", sans.family);
  root.style.setProperty("--editor-font-family", mono.family);
  root.style.setProperty("--editor-font-size", `${settings.editorFontSize}px`);
  root.style.setProperty("--editor-ligatures", settings.ligatures ? "normal" : "none");
}

export function saveFontSettings(settings: FontSettings): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    applyFontSettingsToDOM(settings);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: settings }));
  } catch {
    // quota exceeded or private mode
  }
}

// Auto-initialize on import in browser
if (typeof window !== "undefined") {
  applyFontSettingsToDOM(getStoredFontSettings());
}

export function useFontSettings() {
  const [settings, setSettings] = useState<FontSettings>(getStoredFontSettings);

  useEffect(() => {
    applyFontSettingsToDOM(settings);
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<FontSettings>).detail;
      if (detail) {
        setSettings(detail);
        applyFontSettingsToDOM(detail);
      }
    };
    window.addEventListener(CHANGE_EVENT, handler);
    return () => window.removeEventListener(CHANGE_EVENT, handler);
  }, [settings]);

  const updateSettings = (partial: Partial<FontSettings>) => {
    const next = { ...settings, ...partial };
    setSettings(next);
    saveFontSettings(next);
  };

  const resetSettings = () => {
    setSettings(DEFAULT_FONT_SETTINGS);
    saveFontSettings(DEFAULT_FONT_SETTINGS);
  };

  const activeMonoFont: FontOption =
    MONO_FONTS.find((f) => f.id === settings.monoFontId) ?? MONO_FONTS[0]!;
  const activeSansFont: FontOption =
    SANS_FONTS.find((f) => f.id === settings.sansFontId) ?? SANS_FONTS[0]!;

  return {
    settings,
    updateSettings,
    resetSettings,
    activeMonoFont,
    activeSansFont,
  };
}
